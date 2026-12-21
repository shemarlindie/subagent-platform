import assert from "node:assert/strict";
import { access, chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { git } from "./git.ts";

// Larger than a pipe buffer, so the write is still pending when Git exits.
const input = "x".repeat(8 * 1024 * 1024);

test("git ignores input left unread by a command that exits at once", async (t) => {
  const dir = await testDirectory(t, "workspace-git-");
  const unhandled: unknown[] = [];
  const onUncaught = (error: unknown) => unhandled.push(error);
  process.on("uncaughtException", onUncaught);

  try {
    for (let i = 0; i < 5; i++) {
      assert.match(await git(dir, ["--version"], undefined, input), /^git /);
    }

    // Let any stream error emitted after the exit surface.
    await new Promise((done) => setTimeout(done, 50));
  } finally {
    process.off("uncaughtException", onUncaught);
  }

  assert.deepEqual(unhandled, []);
});

test("git still rejects a failing command that was given input", async (t) => {
  const dir = await testDirectory(t, "workspace-git-");

  await assert.rejects(
    git(dir, ["rev-parse", "--verify", "HEAD"], undefined, input),
    /not a git repository/,
  );
});

test("git runs no hook or fsmonitor from repository config", async (t) => {
  const dir = await testDirectory(t, "workspace-git-");
  const marker = join(dir, "ran");

  for (const name of [
    "fsmonitor",
    "pre-commit",
    "post-commit",
    "post-checkout",
  ]) {
    await writeFile(join(dir, name), `#!/bin/sh\ntouch "${marker}"\n`);
    await chmod(join(dir, name), 0o755);
  }

  const repo = join(dir, "repo");
  await git(dir, ["init", "-q", repo]);
  await git(repo, ["config", "core.hooksPath", dir]);
  await git(repo, ["config", "core.fsmonitor", join(dir, "fsmonitor")]);

  await writeFile(join(repo, "file.txt"), "content\n");
  await git(repo, ["status", "--porcelain"]);
  await git(repo, ["add", "-A"]);

  await git(repo, [
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-qm",
    "first",
  ]);

  await git(repo, ["worktree", "add", "-q", join(dir, "worktree")]);

  await assert.rejects(access(marker));
});
