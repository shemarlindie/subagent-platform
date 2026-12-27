import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { structuredPatch } from "diff";
import { test, type TestContext } from "vitest";

import { readMessages } from "../../../src/core/service/features/tasks/conversation/message-poll.ts";
import {
  startSchema,
  type Task,
} from "../../../src/core/shared/tasks/model.ts";
import { testHost } from "../../support/helpers.ts";
import { git, workspaceFixture } from "./workspace-test-harness.ts";

async function setup(context: TestContext) {
  const fixture = await workspaceFixture(context, {
    "tracked.txt": "committed content\n",
  });

  return { ...fixture, git: git.bind(null, fixture.repo) };
}

function task(repository: string, revision: string): Task {
  return {
    ...startSchema.parse({
      repository,
      revision,
      provider: "fixture",
      title: "Review edits",
      description: "Review edits",
      workspace_strategy: "current_repo",
    }),
    id: "test-task",
    title: "Review edits",
    owner: "alice",
    status: "queued",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    created_by: "user",
    pending_steers: [],
    queue: [],
    turn: 0,
    runtime_ms: 0,
  };
}

async function dirty(repo: string, git: (...args: string[]) => string) {
  await writeFile(join(repo, "tracked.txt"), "staged content\n");
  git("add", "tracked.txt");

  await writeFile(
    join(repo, "tracked.txt"),
    "staged content\nunstaged content\n",
  );

  await writeFile(join(repo, "new file.txt"), "untracked content\n");
}

test("current repository rejects a non-HEAD revision without altering the checkout", async (context) => {
  const s = await setup(context);

  await dirty(s.repo, s.git);
  const before = s.git("status", "--porcelain");
  const t = task(s.repo, s.git("rev-parse", "HEAD").trim());

  await assert.rejects(
    s.c.workspaces.plan(t, "agent/", () => false),
    /HEAD/,
  );

  assert.equal(t.workspace, undefined);
  assert.equal(s.git("status", "--porcelain"), before);

  assert.equal(
    s.git("worktree", "list", "--porcelain").match(/^worktree /gm)?.length,
    1,
  );
});

test("current repository review prompts leave out the working tree diff", async (context) => {
  const s = await setup(context);

  await dirty(s.repo, s.git);
  let receivedPrompt = "";

  s.provider.run = async (context, prompt) => {
    assert.equal(context.task.workspace, s.repo);
    receivedPrompt = prompt;

    return {
      reply: "Reviewed",
    };
  };

  const before = s.git("status", "--porcelain");

  const started = await s.c.start(
    "alice",
    {
      repository: s.repo,
      title: "Review my uncommitted edits",
      description: "Review my uncommitted edits",
      provider: "fixture",
      workspace_strategy: "current_repo",
    },
    testHost,
  );

  const completed = await s.done(started.id);
  assert.equal(completed.status, "completed", completed.error);

  assert.equal(receivedPrompt, started.description);

  assert.equal(completed.workspace, s.repo);
  assert.equal(completed.base_commit, s.git("rev-parse", "HEAD").trim());

  assert.equal(
    s.git("worktree", "list", "--porcelain").match(/^worktree /gm)?.length,
    1,
  );

  assert.equal(
    readMessages(s.c.store, s.c.visuals, "alice", completed.id, 0).messages.at(
      -1,
    )?.changes,
    undefined,
  );

  assert.equal(s.git("status", "--porcelain"), before);

  assert.equal(
    await readFile(join(s.repo, "tracked.txt"), "utf8"),
    "staged content\nunstaged content\n",
  );
});

test("current repository settings persist, are owner-scoped, and allow task overrides", async (context) => {
  const s = await setup(context);
  s.c.stopped = true;

  assert.equal(
    s.c.settings.values("alice", testHost).task.workspace_strategy,
    "current_repo",
  );

  assert.equal(
    startSchema.parse({
      provider: "claude",
      repository: "/repo",
      description: "Review",
    }).workspace_strategy,
    "current_repo",
  );

  assert.equal(
    (
      await s.c.start(
        "alice",
        {
          repository: s.repo,
          title: "Review defaults",
          description: "Review defaults",
        },
        testHost,
      )
    ).workspace_strategy,
    "current_repo",
  );

  s.c.settings.update(
    "alice",
    {
      set: { task: { workspace_strategy: "worktree" } },
    },
    testHost,
  );

  assert.equal(
    s.c.settings.values("alice", testHost).task.workspace_strategy,
    "worktree",
  );

  assert.equal(
    s.c.settings.values("bob", testHost).task.workspace_strategy,
    "current_repo",
  );

  const inherited = await s.c.start(
    "alice",
    {
      repository: s.repo,
      title: "Review",
      description: "Review",
    },
    testHost,
  );

  const overridden = await s.c.start(
    "alice",
    {
      repository: s.repo,
      title: "Implement",
      description: "Implement",
      workspace_strategy: "current_repo",
    },
    testHost,
  );

  assert.equal(inherited.workspace_strategy, "worktree");
  assert.equal(overridden.workspace_strategy, "current_repo");

  const { Settings } =
    await import("../../../src/core/service/features/settings/settings.ts");

  assert.equal(
    new Settings(s.c.store.database, () => ["fixture"]).values(
      "alice",
      testHost,
    ).task.workspace_strategy,
    "worktree",
  );
});

test("current repository write profiles edit the checkout while preserving unrelated staged and unstaged changes", async (context) => {
  const s = await setup(context);

  await writeFile(
    join(s.repo, "implementation.ts"),
    "export const value = 1;\n",
  );

  s.git("add", "implementation.ts");

  s.git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "implementation",
  );

  await dirty(s.repo, s.git);
  const staged = s.git("diff", "--cached");

  const unrelatedTracked = await readFile(join(s.repo, "tracked.txt"), "utf8");

  const unrelatedNew = await readFile(join(s.repo, "new file.txt"), "utf8");

  s.provider.run = async (context) => {
    assert.equal(context.task.worker_profile, "implementer");
    assert.equal(context.task.workspace, s.repo);

    await writeFile(
      join(context.task.workspace, "implementation.ts"),
      "export const value = 2;\n",
    );

    context.fileChanged({
      path: join(context.task.workspace, "implementation.ts"),
      hunks: structuredPatch(
        "",
        "",
        "export const value = 1;\n",
        "export const value = 2;\n",
      ).hunks,
      source: "tool",
    });

    return {
      reply: "Implemented",
    };
  };

  const started = await s.c.start(
    "alice",
    {
      repository: s.repo,
      title: "Update implementation.ts",
      description: "Update implementation.ts",
      provider: "fixture",
      worker_profile: "implementer",
      workspace_strategy: "current_repo",
    },
    testHost,
  );

  const completed = await s.done(started.id);
  assert.equal(completed.status, "completed", completed.error);

  assert.equal(
    await readFile(join(s.repo, "implementation.ts"), "utf8"),
    "export const value = 2;\n",
  );

  assert.equal(
    await readFile(join(s.repo, "tracked.txt"), "utf8"),
    unrelatedTracked,
  );

  assert.equal(
    await readFile(join(s.repo, "new file.txt"), "utf8"),
    unrelatedNew,
  );

  assert.equal(s.git("diff", "--cached"), staged);

  assert.equal(
    s.git("worktree", "list", "--porcelain").match(/^worktree /gm)?.length,
    1,
  );

  const changes = readMessages(
    s.c.store,
    s.c.visuals,
    "alice",
    completed.id,
    0,
  ).messages.at(-1)?.changes;

  assert.deepEqual(
    changes?.files.map((file) => file.path),
    ["implementation.ts"],
  );

  assert.equal(changes?.additions, 1);
  assert.equal(changes?.deletions, 1);
});
