import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { structuredPatch } from "diff";
import { onTestFinished } from "vitest";

import {
  FixtureProvider,
  type FixtureProviderOptions,
} from "../../../../../../dev/service/fixture-provider.ts";
import { copyCommittedRepository } from "../../../../../../tests/support/repository-test-harness.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import type { Provider, RunContext } from "../../providers/types.ts";
import { branchTip } from "../../workspaces/workspace-deletion.ts";
import { Workspaces } from "../../workspaces/workspace.ts";
import { Store } from "../storage/store.ts";
import {
  ARCHIVE_CLEANUP_DELAY_MS,
  cleanArchivedTasks,
} from "./archive-cleanup.ts";
import { Control } from "./control.ts";

export { until } from "../../../../../../tests/support/until.ts";

/** Archive or restore tasks, then wait for provider sessions that are still pending. */
export async function archiveTasks(c: Control, ids: string[], archived = true) {
  const result = await c.archives.set("alice", ids, archived);
  await c.archives.sessions.settle(ids);

  return result;
}

/** Runs the archive cleanup sweep as it would run an hour from now. */
export const cleanLater = (c: Control) =>
  cleanArchivedTasks(c, Date.now() + ARCHIVE_CLEANUP_DELAY_MS);

export async function setup(
  provider: Provider = new TestProvider(),
  concurrency = 2,
) {
  const dir = await realpath(
    await mkdtemp(join(tmpdir(), "subagent-platform-test-")),
  );

  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  await copyCommittedRepository(repo);

  const db = join(dir, "tasks.sqlite");
  const store = new Store(db);

  const c = new Control(
    store,
    new Workspaces(join(dir, "worktrees"), [repo]),
    new Map([[provider.id, provider]]),
    concurrency,
  );

  onTestFinished(async ({ task }) => {
    if (!store.database.client.isOpen) return;

    // A wait for a status that never comes only reports a timeout.
    if (task.result?.state === "fail") {
      for (const { id, status, error, project_review } of store.all()) {
        const reason = error ?? project_review?.error ?? "no error";
        console.error(`${id} ${status}: ${reason}`);
      }
    }

    await c.close();
  });

  return { dir, repo, db, store, c };
}

export const input = (repository: string, description = "Investigate") => ({
  provider: "fixture",
  repository,
  description,
  workspace_strategy: "worktree",
});

/** Skip incidental delays, retaining explicit millisecond timing markers. */
export class TestProvider extends FixtureProvider {
  constructor(options: FixtureProviderOptions = {}) {
    super({ turnDelayMs: 0, replyPaceMs: 0, ...options });
  }
}

/** The prompt each turn of a task started with. */
export class PromptRecorder extends TestProvider {
  prompts: string[] = [];
  override async run(c: RunContext, p: string) {
    this.prompts.push(p);

    return super.run(c, p);
  }
}

/** A task's events of one type. */
export function eventData(store: Store, id: string, type: string) {
  return store
    .events(id, "alice")
    .filter((e) => e.type === type)
    .map((e) => e.data);
}

/** The request a task is waiting on. */
export function pendingInput(store: Store, id: string, owner = "alice") {
  const request = store.get(id, owner).pending_input;
  assert.ok(request, "The task is waiting for input");

  return request;
}

/** The text of a task's latest reply. */
export function latestReply(store: Store, id: string) {
  const reply = store.latestEvent(id, "agent.reply");
  assert.ok(reply, "The task replied");

  return String(reply.data.text);
}

/** Records prompts, and writes a file for a task described as "Write". */
export class FileWriter extends TestProvider {
  readonly prompts = new Map<string, string>();

  constructor(
    private readonly path: string,
    private readonly content: string,
  ) {
    super();
  }

  override async run(c: RunContext, p: string) {
    this.prompts.set(c.task.id, p);

    if (c.task.description === "Write") {
      assert.ok(c.task.workspace);
      const path = join(c.task.workspace, this.path);
      await writeFile(path, this.content);

      c.fileChanged({
        path,
        hunks: structuredPatch("", "", "", this.content).hunks,
        created: true,
        source: "tool",
      });
    }

    return super.run(c, p);
  }
}

export async function assertBranchExists({ repository, branch }: Task) {
  assert.ok(branch);
  assert.ok(await branchTip(repository, branch));
}
