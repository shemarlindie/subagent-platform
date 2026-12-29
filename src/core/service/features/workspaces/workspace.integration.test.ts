import assert from "node:assert/strict";
import {
  access,
  chmod,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { task } from "../../../../../dev/service/fixture-provider-test-helpers.ts";
import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { testDirectoryLinks } from "../../../../../tests/support/links.ts";
import { copyCommittedRepository } from "../../../../../tests/support/repository-test-harness.ts";
import { git } from "./git.ts";
import { Workspaces } from "./workspace.ts";

testDirectoryLinks(
  "cleanup never takes a task branch from an enclosing or redirected repository",
  async (linkDirectory, t) => {
    const dir = await realpath(await testDirectory(t, "worktree-owner-"));
    const outer = join(dir, "outer");
    await copyCommittedRepository(outer);
    const workspaces = new Workspaces(join(dir, "trees"), []);
    const saved = task("task_archived");
    saved.workspace_strategy = "worktree";
    saved.workspace = join(workspaces.root, "archived");
    saved.workspace_removed = true;
    saved.branch = "test/archived";
    await git(outer, ["branch", saved.branch]);

    await mkdir(join(outer, "former"));
    await linkDirectory(outer, join(dir, "redirected"));

    for (const path of [join(outer, "former"), join(dir, "redirected")]) {
      saved.repository = path;
      const review = await workspaces.deletion(saved);
      assert.equal(review.retained?.branch, saved.branch);
      await workspaces.discard(saved, review.version);
    }

    await git(outer, ["show-ref", "--verify", `refs/heads/${saved.branch}`]);
  },
);

test("cleanup keeps a moved worktree's registration and deletes only an unused branch", async (t) => {
  const dir = await realpath(await testDirectory(t, "missing-worktree-"));
  const repository = join(dir, "repo");
  await copyCommittedRepository(repository);
  const workspaces = new Workspaces(join(dir, "trees"), [repository]);
  const saved = task();
  saved.workspace_strategy = "worktree";
  saved.repository = repository;
  const plan = await workspaces.plan(saved, "test/", () => false);
  await workspaces.materialize(saved, plan);
  const moved = join(dir, "moved");
  await writeFile(join(plan.workspace, "file"), "staged");
  await git(plan.workspace, ["add", "file"]);
  await rename(plan.workspace, moved);

  assert.equal(await workspaces.removeCleanWorktree(saved), false);
  const restore = await workspaces.plan(saved, "test/", () => false);
  await assert.rejects(workspaces.materialize(saved, restore), /staged/);
  const review = await workspaces.deletion(saved);
  assert.equal(review.retained?.branch, saved.branch);
  await workspaces.discard(saved, review.version);
  assert.equal(await git(moved, ["show", ":file"]), "staged");

  await rename(moved, plan.workspace);
  assert.equal((await workspaces.deletion(saved)).worktree, plan.workspace);
  await git(repository, ["worktree", "remove", "--force", plan.workspace]);
  assert.equal(await workspaces.removeCleanWorktree(saved), false);
  await assert.rejects(workspaces.discard(saved, review.version), /changed/);
  const current = await workspaces.deletion(saved);
  assert.equal(current.branch, saved.branch);
  await workspaces.discard(saved, current.version);
  assert.equal((await workspaces.deletion(saved)).branch, undefined);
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

  const inspect = () => workspaces.plan(candidate, "test/", () => false);

  const original = await inspect();
  assert.ok(original.commit);

  await git(repository, [
    "config",
    "filter.log.smudge",
    `echo ran >> "${marker.replaceAll("\\", "/")}" && cat`,
  ]);

  candidate.title = "Renamed during review";
  const reviewed = await inspect();
  assert.ok(reviewed.filter);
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
  assert.equal((await inspect()).commit, undefined);
  await git(repository, ["worktree", "remove", reviewed.workspace]);
  const restore = await inspect();
  assert.equal(restore.commit, reviewed.commit);
  assert.equal(restore.filter, reviewed.filter);

  await assert.rejects(
    workspaces.materialize(candidate, restore, revoked),
    /Approval removed/,
  );

  assert.equal(await readFile(marker, "utf8"), first);
  await workspaces.materialize(candidate, restore);
  assert.equal(await readFile(marker, "utf8"), first + first);

  // A stale plan must never delete an intervening checkout or run its filters again.
  await assert.rejects(workspaces.materialize(candidate, restore), /in use/);

  assert.equal(await readFile(marker, "utf8"), first + first);

  const moved = join(dir, "moved");

  for (const args of [["-c", "other"], ["--detach"]]) {
    await git(reviewed.workspace, ["switch", ...args]);
    await rename(reviewed.workspace, moved);
    await assert.rejects(workspaces.materialize(candidate, restore), /branch/);
    await rename(moved, reviewed.workspace);
  }

  assert.ok(candidate.branch);
  await git(reviewed.workspace, ["switch", candidate.branch]);
  await rm(reviewed.workspace, { recursive: true });
  await workspaces.materialize(candidate, restore);
  assert.equal(await readFile(marker, "utf8"), first.repeat(3));
});
