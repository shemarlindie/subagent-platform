import assert from "node:assert/strict";
import {
  access,
  chmod,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { task } from "../../../../../dev/service/fixture-provider-test-helpers.ts";
import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { copyCommittedRepository } from "../../../../../tests/support/repository-test-harness.ts";
import { git } from "./git.ts";
import { Workspaces } from "./workspace.ts";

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

test("inspecting creation and restoration pins the revision without running a Git filter", async (t) => {
  const dir = await realpath(await testDirectory(t, "worktree-review-"));
  const repository = join(dir, "repo");
  const marker = join(dir, "marker");

  await copyCommittedRepository(repository, {
    ".gitattributes": "one filter=log\n",
    one: "1",
  });

  await git(repository, ["init", "--separate-git-dir", join(dir, "metadata")]);

  const workspaces = new Workspaces(join(dir, "trees"), [repository]);
  const candidate = task("task_1234567890");
  candidate.repository = repository;
  candidate.workspace_strategy = "worktree";

  const inspect = () =>
    workspaces.inspectWorktree(candidate, "test/", () => false);

  const original = await inspect();
  assert.ok(original?.commit);

  await git(repository, [
    "config",
    "filter.log.smudge",
    `echo ran >> "${marker.replaceAll("\\", "/")}" && cat`,
  ]);

  candidate.title = "Renamed during review";
  const reviewed = await inspect();
  assert.ok(reviewed?.filter);
  assert.equal(reviewed.workspace, original.workspace);
  // Git can already have checkout filters installed for this user.
  assert.notEqual(reviewed.filter, original.filter);

  await assert.rejects(
    workspaces.materialize(candidate, original),
    /filters changed/,
  );

  const revoked = () => {
    throw new Error("Approval removed");
  };

  await assert.rejects(
    workspaces.materialize(candidate, reviewed, revoked),
    /Approval removed/,
  );

  await assert.rejects(access(marker));
  await workspaces.materialize(candidate, reviewed);
  const first = await readFile(marker, "utf8");
  assert.match(first, /ran/);
  assert.equal((await inspect())?.commit, undefined);
  await git(repository, ["worktree", "remove", reviewed.workspace]);
  const restore = await inspect();
  assert.equal(restore?.commit, reviewed.commit);
  assert.equal(restore?.filter, reviewed.filter);

  await assert.rejects(
    workspaces.recreateWorktree(candidate, restore, revoked),
    /Approval removed/,
  );

  assert.equal(await readFile(marker, "utf8"), first);
  await workspaces.recreateWorktree(candidate, restore);
  assert.equal(await readFile(marker, "utf8"), first + first);

  // A stale plan must never delete an intervening checkout or run its filters again.
  await assert.rejects(
    workspaces.recreateWorktree(candidate, restore),
    /in use/,
  );

  assert.equal(await readFile(marker, "utf8"), first + first);

  await git(reviewed.workspace, ["switch", "-c", "other"]);
  await rm(reviewed.workspace, { recursive: true });
  await workspaces.recreateWorktree(candidate, restore);
  assert.equal(await readFile(marker, "utf8"), first.repeat(3));
});
