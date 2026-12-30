import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { structuredPatch } from "diff";
import { test, type TestContext } from "vitest";

import { readMessages } from "../../../src/core/service/features/tasks/conversation/message-poll.ts";
import { testHost } from "../../support/helpers.ts";
import { git, workspaceFixture } from "./workspace-test-harness.ts";

const before = "export const value = 1;\n";
const after = "export const value = 2;\n";

function setup(context: TestContext) {
  return workspaceFixture(context, {
    "tracked.txt": "committed content\n",
    "implementation.ts": before,
  });
}

test("in-place tasks require literal HEAD before a task is saved", async (context) => {
  const { c, repo } = await setup(context);

  await assert.rejects(
    c.start(
      "alice",
      {
        repository: repo,
        description: "Review",
        workspace_strategy: "current_repo",
        revision: git(repo, "rev-parse", "HEAD").trim(),
      },
      testHost,
    ),
    /requires revision HEAD/,
  );

  assert.deepEqual(c.store.all(), []);
});

test("an in-place edit leaves unrelated changes out of the prompt and the recorded files", async (context) => {
  const { c, repo, provider, done } = await setup(context);
  const implementation = join(repo, "implementation.ts");
  const tracked = join(repo, "tracked.txt");
  const untracked = join(repo, "new file.txt");
  const description = "Update implementation.ts";

  await writeFile(tracked, "staged content\n");
  git(repo, "add", "tracked.txt");
  const staged = git(repo, "diff", "--cached");
  await writeFile(tracked, "staged content\nunstaged content\n");
  await writeFile(untracked, "untracked content\n");

  provider.run = async (context, prompt) => {
    assert.equal(context.task.worker_profile, "implementer");
    assert.equal(context.task.workspace, repo);
    assert.equal(prompt, description);
    await writeFile(implementation, after);

    context.fileChanged({
      path: implementation,
      hunks: structuredPatch("", "", before, after).hunks,
      source: "tool",
    });

    return { reply: "Implemented" };
  };

  const { id } = await c.start(
    "alice",
    {
      repository: repo,
      provider: provider.id,
      worker_profile: "implementer",
      description,
    },
    testHost,
  );

  const completed = await done(id);
  assert.equal(completed.status, "completed", completed.error);
  assert.equal(completed.base_commit, git(repo, "rev-parse", "HEAD").trim());

  assert.equal(await readFile(implementation, "utf8"), after);

  assert.equal(
    await readFile(tracked, "utf8"),
    "staged content\nunstaged content\n",
  );

  assert.equal(await readFile(untracked, "utf8"), "untracked content\n");
  assert.equal(git(repo, "diff", "--cached"), staged);

  assert.equal(
    git(repo, "worktree", "list", "--porcelain").match(/^worktree /gm)?.length,
    1,
  );

  const changes = readMessages(c.store, c.visuals, "alice", id, 0).messages.at(
    -1,
  )?.changes;

  assert.deepEqual(
    changes?.files.map((file) => file.path),
    ["implementation.ts"],
  );

  assert.equal(changes?.additions, 1);
  assert.equal(changes?.deletions, 1);
});
