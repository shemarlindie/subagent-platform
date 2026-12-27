import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, realpath, rm } from "node:fs/promises";
import { join } from "node:path";

import { test, type TestContext } from "vitest";

import { blockDirectory } from "../../../../../../tests/support/block-directory.ts";
import {
  testDirectory,
  testHost,
} from "../../../../../../tests/support/helpers.ts";
import { copyCommittedRepository } from "../../../../../../tests/support/repository-test-harness.ts";
import { Workspaces } from "../../workspaces/workspace.ts";
import { readMessages } from "../conversation/message-poll.ts";
import { Store } from "../storage/store.ts";
import { FileWriter, TestProvider, until } from "./control-test-harness.ts";
import { Control } from "./control.ts";

/** Approved folders in each Git state. */
async function folders(context: TestContext, provider = new TestProvider()) {
  const dir = await realpath(await testDirectory(context, "plain-folders-"));

  const plain = join(dir, "plain");
  const unborn = join(dir, "unborn");
  const repo = join(dir, "repo");
  const roots = [plain, unborn, repo];

  await mkdir(plain);
  await mkdir(unborn);
  execFileSync("git", ["init", "-q", unborn]);
  await copyCommittedRepository(repo);

  const store = new Store(join(dir, "tasks.sqlite"));

  const c = new Control(
    store,
    new Workspaces(join(dir, "worktrees"), roots, roots),
    new Map([[provider.id, provider]]),
  );

  context.onTestFinished(() => c.close());

  const start = (repository: string, extra: Record<string, unknown> = {}) =>
    c.start(
      "alice",
      {
        provider: "fixture",
        repository,
        description: "Write",
        worker_profile: "implementer",
        ...extra,
      },
      testHost,
    );

  const finished = async (id: string, turn = 1) => {
    await until(() => {
      const t = store.get(id, "alice");

      return (
        (t.status === "completed" || t.status === "failed") && t.turn >= turn
      );
    });

    return store.get(id, "alice");
  };

  return { dir, plain, unborn, repo, store, c, start, finished };
}

test("a task runs in place in a plain folder and records its edits", async (context) => {
  const provider = new FileWriter("note.txt", "hello\n");
  const f = await folders(context, provider);
  const t = await f.finished((await f.start(f.plain)).id);

  assert.equal(t.status, "completed", t.error);
  assert.equal(t.workspace, f.plain);
  assert.equal(t.base_commit, undefined);
  assert.equal(t.no_git, true);

  assert.equal(provider.prompts.get(t.id), t.description);

  assert.deepEqual(
    readMessages(f.store, f.c.visuals, "alice", t.id, 0)
      .messages.at(-1)
      ?.changes?.files.map((file) => file.path),
    ["note.txt"],
  );
});

test("a task runs in place in a repository with no commits", async (context) => {
  const f = await folders(context);
  const t = await f.finished((await f.start(f.unborn)).id);

  assert.equal(t.status, "completed", t.error);
  assert.equal(t.workspace, f.unborn);
  assert.equal(t.base_commit, undefined);
  assert.equal(t.no_git, undefined);
});

test("an explicit worktree or revision fails at once without commits", async (context) => {
  const f = await folders(context);

  for (const repository of [f.plain, f.unborn]) {
    await assert.rejects(
      f.start(repository, { workspace_strategy: "worktree" }),
      /Worktrees need a Git repository with at least one commit/,
    );
  }

  f.c.settings.update(
    "alice",
    {
      set: { task: { workspace_strategy: "worktree" } },
    },
    testHost,
  );

  await assert.rejects(
    f.start(f.plain, { revision: "main" }),
    /Worktrees need a Git repository with at least one commit/,
  );
});

test("a saved worktree default falls back, and only a writing task reports it", async (context) => {
  const f = await folders(context);

  // A current_repo default loses nothing.
  assert.equal((await f.start(f.plain)).workspace_fallback, undefined);

  f.c.settings.update(
    "alice",
    {
      set: { task: { workspace_strategy: "worktree" } },
    },
    testHost,
  );

  const plain = await f.start(f.plain);
  assert.equal(plain.workspace_strategy, "current_repo");
  assert.equal(plain.workspace_fallback, "no_git");

  assert.equal((await f.start(f.unborn)).workspace_fallback, "no_commits");

  // The panel sends the strategy it shows, and the same conditions apply.
  assert.equal(
    (await f.start(f.plain, { workspace_strategy: "current_repo" }))
      .workspace_fallback,
    "no_git",
  );

  const reviewer = await f.start(f.plain, { worker_profile: "reviewer" });
  assert.equal(reviewer.workspace_strategy, "current_repo");
  assert.equal(reviewer.workspace_fallback, undefined);

  const ready = await f.start(f.repo);
  assert.equal(ready.workspace_strategy, "worktree");
  assert.equal(ready.workspace_fallback, undefined);
});

test("git init between turns clears no_git and the next turn still runs", async (context) => {
  const provider = new TestProvider();

  provider.run = async (ctx) => {
    ctx.editUnrecorded();

    return { reply: "Done" };
  };

  const f = await folders(context, provider);
  const first = await f.finished((await f.start(f.plain)).id);
  assert.equal(first.no_git, true);

  execFileSync("git", ["init", "-q", f.plain]);
  await f.c.send("alice", first.id, "Continue", "user");

  const second = await f.finished(first.id, 2);
  assert.equal(second.status, "completed", second.error);
  assert.equal(second.no_git, undefined);
  assert.equal(second.base_commit, undefined);
  const { messages } = readMessages(f.store, f.c.visuals, "alice", first.id, 0);

  assert.deepEqual(
    messages.filter((m) => m.kind === "reply").map((m) => m.changes?.no_git),
    [true, false],
  );
});

test("a removed .git doesn't fail the task's next new session", async (context) => {
  const f = await folders(context);
  const first = await f.finished((await f.start(f.repo)).id);
  assert.ok(first.base_commit);

  await rm(join(f.repo, ".git"), { recursive: true, force: true });
  delete first.session_id;
  delete first.session_state_ref;
  f.store.save(first);
  await f.c.send("alice", first.id, "Continue", "user");

  const second = await f.finished(first.id, 2);
  assert.equal(second.status, "completed", second.error);
  assert.equal(second.no_git, true);
});

test.skipIf(process.getuid?.() === 0)(
  "a blocked root doesn't stop tasks in other projects",
  async (context) => {
    const f = await folders(context);
    const parent = join(f.dir, "parent");
    const blocked = join(parent, "blocked");
    await mkdir(blocked, { recursive: true });
    f.c.workspaces.allowedRoots.push(blocked);
    f.c.workspaces.exactRoots.push(blocked);
    await blockDirectory(parent);

    assert.equal((await f.start(f.plain)).repository, f.plain);
  },
);
