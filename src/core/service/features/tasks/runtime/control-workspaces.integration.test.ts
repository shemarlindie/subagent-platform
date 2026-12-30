import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { onTestFinished, test, vi } from "vitest";

import { commitEmpty } from "../../../../../../tests/support/git.ts";
import { testHost } from "../../../../../../tests/support/helpers.ts";
import { storageTask } from "../storage/store-test-harness.ts";
import { Store } from "../storage/store.ts";
import {
  ARCHIVE_CLEANUP_DELAY_MS,
  cleanArchivedTasks,
} from "./archive-cleanup.ts";
import {
  archiveTasks,
  assertBranchExists,
  cleanLater,
  input,
  pause,
  setup,
  TestProvider,
  until,
} from "./control-test-harness.ts";
import type { Control } from "./control.ts";

async function completedTask(c: Control, repo: string) {
  const { id } = await c.start("alice", input(repo), testHost);
  await until(() => c.store.get(id, "alice").status === "completed");

  return c.store.get(id, "alice");
}

test("worktree branches use the owner's prefix, and Git rejects invalid names", async () => {
  const { c, store, repo, dir } = await setup();

  assert.throws(() =>
    c.settings.update(
      "alice",
      {
        set: { task: { worktree_branch_prefix: "a b/" } },
      },
      testHost,
    ),
  );

  c.settings.update(
    "alice",
    {
      set: { task: { worktree_branch_prefix: "work/" } },
    },
    testHost,
  );

  const t = await completedTask(c, repo);
  const name = `investigate-${t.id.slice(5, 11)}`;
  assert.equal(t.branch, `work/${name}`);

  assert.equal(t.workspace, join(dir, "worktrees", name));

  execFileSync("git", [
    "-C",
    repo,
    "rev-parse",
    "--verify",
    `refs/heads/work/${name}`,
  ]);

  // Allowed characters can still form an invalid ref.
  c.settings.update(
    "alice",
    {
      set: { task: { worktree_branch_prefix: "a..b/" } },
    },
    testHost,
  );

  const bad = await c.start("alice", input(repo), testHost);
  await until(() => store.get(bad.id, "alice").status === "failed");

  assert.match(
    store.get(bad.id, "alice").error ?? "",
    /Invalid worktree branch/,
  );

  assert.equal(store.get(bad.id, "alice").workspace, undefined);
});

test("a follow-up restores the missing worktree from its branch or base without pruning another worktree", async () => {
  const { c, store, repo, dir } = await setup();

  const paused = await c.start("alice", input(repo, "[input]"), testHost);
  await until(() => !!store.get(paused.id, "alice").pending_input);
  await c.interrupt("alice", paused.id);
  const deleted = store.get(paused.id, "alice").workspace;
  assert.ok(deleted);

  // Both folders are gone when the task resumes, but only the task's own
  // worktree is forgotten. The other may be out of reach for now.
  const other = join(dir, "other");
  execFileSync("git", ["-C", repo, "worktree", "add", "--detach", other]);
  await rename(other, `${other}-moved`);
  await rm(deleted, { recursive: true });

  await assert.rejects(
    c.workspaces.workspaceForRead(store.get(paused.id, "alice")),
    /workspace was removed/,
  );

  await c.send("alice", paused.id, "Carry on", "user");
  await until(() => store.get(paused.id, "alice").status === "completed");
  const resumed = store.get(paused.id, "alice").workspace;
  assert.ok(resumed && existsSync(resumed));
  await rename(`${other}-moved`, other);
  execFileSync("git", ["-C", other, "status"]);
  const { branch } = store.get(paused.id, "alice");
  assert.ok(branch);
  execFileSync("git", ["-C", repo, "worktree", "remove", resumed]);
  execFileSync("git", ["-C", repo, "branch", "-D", branch]);
  await c.send("alice", paused.id, "Once more", "user");
  await until(() => store.get(paused.id, "alice").turn === 3);
  await until(() => store.get(paused.id, "alice").status === "completed");
  const recreated = store.get(paused.id, "alice");
  assert.equal(recreated.branch, branch);
  assert.ok(recreated.workspace);

  assert.equal(
    execFileSync("git", ["-C", recreated.workspace, "rev-parse", "HEAD"])
      .toString()
      .trim(),
    recreated.base_commit,
  );

  assert.deepEqual(
    store
      .events(paused.id, "alice")
      .filter((e) => e.type === "task.worktree_recreated")
      .map((e) => e.data),
    [{ from: "branch" }, { from: "base" }],
  );
});

test("bulk archive checks ownership and skips running or pending work", async () => {
  const { c, store } = await setup();
  store.save(storageTask("done", "completed"));
  store.save(storageTask("running", "running"));

  store.save({
    ...storageTask("asking", "interrupted"),
    pending_input: {
      id: "i",
      tool: "AskUserQuestion",
      kind: "question",
      input: {},
    },
  });

  store.save({
    ...storageTask("queued", "interrupted"),
    queue: [{ id: "m", message: "Next", from: "user", delivery: "queue" }],
  });

  await assert.rejects(c.archives.set("bob", ["done"], true), /not found/);

  assert.deepEqual(
    await archiveTasks(c, ["done", "running", "asking", "queued"]),
    {
      task_ids: ["done"],
      skipped: ["running", "asking", "queued"],
    },
  );

  assert.deepEqual(await archiveTasks(c, ["done", "running"], false), {
    task_ids: ["done", "running"],
    skipped: [],
  });
});

test("archive cleanup an hour later removes clean worktrees and keeps those with uncommitted changes", async () => {
  const { c, store, repo } = await setup();

  const clean = await completedTask(c, repo);
  const dirty = await completedTask(c, repo);
  const dirtyPath = dirty.workspace;
  assert.ok(dirtyPath);
  await writeFile(join(dirtyPath, "draft.txt"), "draft\n");

  const result = await archiveTasks(c, [clean.id, dirty.id]);

  assert.deepEqual(result, { task_ids: [clean.id, dirty.id], skipped: [] });
  await cleanLater(c);

  const archivedClean = store.get(clean.id, "alice");
  assert.equal(archivedClean.workspace_removed, true);
  assert.ok(archivedClean.workspace && !existsSync(archivedClean.workspace));

  await assertBranchExists(archivedClean);

  assert.equal(store.get(dirty.id, "alice").workspace_removed, undefined);
  assert.ok(existsSync(join(dirtyPath, "draft.txt")));
});

test("an archived task keeps its pin and worktree for an hour, and unarchives without them after cleanup", async () => {
  const { c, store, repo } = await setup();

  const t = await completedTask(c, repo);
  c.pins.setPins("alice", [{ task_id: t.id, pinned: true }]);

  const archive = (archived: boolean) => archiveTasks(c, [t.id], archived);

  const pin = () =>
    store.list("alice", { archived: "include" })[0]?.pinPosition ?? null;

  const { workspace } = t;
  assert.ok(workspace);
  await archive(true);
  await archive(false);
  assert.equal(pin(), 0);
  assert.ok(existsSync(workspace));

  await archive(true);
  await cleanLater(c);
  await archive(false);
  assert.equal(pin(), null);
  assert.ok(!existsSync(workspace));
});

test("an undo during a session archive leaves the session unarchived", async () => {
  const changes: boolean[] = [];
  let release = () => {};

  const provider = Object.assign(new TestProvider(), {
    async setSessionArchived(_task: unknown, archived: boolean) {
      changes.push(archived);

      if (changes.length === 1) {
        await new Promise<void>((resolve) => (release = resolve));
      }
    },
  });

  const { c, store, repo } = await setup(provider);

  try {
    const t = await completedTask(c, repo);
    const next = await completedTask(c, repo);
    const archiving = archiveTasks(c, [t.id]);
    await until(() => changes.length === 1);
    const superseded = archiveTasks(c, [next.id]);
    await c.send("alice", next.id, "Continue", "parent");
    const undoing = archiveTasks(c, [t.id], false);

    await c.send("alice", t.id, "Continue", "parent");
    assert.equal(store.get(t.id, "alice").status, "queued");

    // The undo and the next turn wait for the native archive.
    assert.deepEqual(changes, [true]);
    release();
    await Promise.all([archiving, superseded, undoing]);
    // The queued archive of the other task was superseded by its message.
    assert.deepEqual(changes, [true, false]);
    await until(() => store.get(t.id, "alice").turn === 2);
  } finally {
    release();
  }
});

/**
 * Holds each worktree removal after Git removes it, until released in order.
 * `releaseAll` stops holding, so closing never waits on a held removal.
 */
function holdRemovals(c: Control) {
  const remove = c.workspaces.removeCleanWorktree.bind(c.workspaces);
  const held: (() => void)[] = [];
  let holding = true;

  vi.spyOn(c.workspaces, "removeCleanWorktree").mockImplementation(
    async (t) => {
      const result = await remove(t);
      if (holding) await new Promise<void>((resolve) => held.push(resolve));

      return result;
    },
  );

  const releaseAll = () => {
    holding = false;
    for (const resolve of held.splice(0)) resolve();
  };

  onTestFinished(releaseAll);

  return {
    held: () => held.length,
    release: () => held.shift()?.(),
    releaseAll,
  };
}

test("a worktree removal holds the task's next turn and its deletion until it finishes", async () => {
  const { c, store, repo } = await setup();
  const removals = holdRemovals(c);

  const t = await completedTask(c, repo);
  const preview = await c.taskDeletionPreview("alice", [t.id], false);

  // Unarchiving and messaging the task during cleanup queues the turn.
  await archiveTasks(c, [t.id]);
  const cleanup = cleanLater(c);
  await until(() => removals.held() === 1);
  await c.send("alice", t.id, "Carry on", "user");
  assert.equal(store.get(t.id, "alice").status, "queued");

  // The removal makes the earlier preview stale, so deletion fails after
  // holding the task, and the queued turn still starts.
  const staleDeletion = c.delete("alice", t.id, false, preview.confirmation);
  removals.release();
  await assert.rejects(staleDeletion, /changed/);
  await cleanup;

  await until(() => {
    const task = store.get(t.id, "alice");

    return task.turn === 2 && task.status === "completed";
  });

  const resumed = store.get(t.id, "alice");
  assert.ok(resumed.workspace && existsSync(resumed.workspace));
  assert.equal(resumed.workspace_removed, undefined);

  // Deletion waits too, so removal can't save the deleted task again.
  const discard = vi.spyOn(c.workspaces, "discard");
  await archiveTasks(c, [t.id]);
  const removing = cleanLater(c);
  await until(() => removals.held() === 1);
  const deleting = c.delete("alice", t.id);
  assert.equal(discard.mock.calls.length, 0);
  removals.release();
  await Promise.all([removing, deleting]);
  assert.equal(store.find(t.id, "alice"), undefined);
});

test("archive cleanup continues past a task deleted during an earlier removal", async () => {
  const { c, store, repo } = await setup();
  const removals = holdRemovals(c);

  const { id: first } = await completedTask(c, repo);
  const { id: deleted } = await completedTask(c, repo);
  const { id: last } = await completedTask(c, repo);
  await archiveTasks(c, [first, deleted, last]);
  const cleanup = cleanLater(c);
  await until(() => removals.held() === 1);
  await c.delete("alice", deleted);
  removals.release();
  await until(() => removals.held() === 1);
  removals.release();
  await cleanup;

  assert.equal(store.get(first, "alice").workspace_removed, true);
  assert.equal(store.get(last, "alice").workspace_removed, true);
});

test("archiving again during cleanup cancels the old cleanup and waits an hour", async () => {
  const { c, store, repo } = await setup();
  const removals = holdRemovals(c);

  const { id: first } = await completedTask(c, repo);
  const { id: second } = await completedTask(c, repo);

  // The first archive is the oldest, so cleanup reaches it first.
  await archiveTasks(c, [first]);
  await pause(5);
  await archiveTasks(c, [second]);
  const cleanup = cleanLater(c);
  await until(() => removals.held() === 1);
  await archiveTasks(c, [second], false);
  const rearchived = Date.now();
  await archiveTasks(c, [second]);
  removals.releaseAll();
  await cleanup;
  assert.equal(store.get(first, "alice").workspace_removed, true);
  assert.equal(store.get(second, "alice").workspace_removed, undefined);

  await cleanArchivedTasks(c, rearchived + ARCHIVE_CLEANUP_DELAY_MS - 1);
  assert.equal(store.get(second, "alice").workspace_removed, undefined);
  await cleanLater(c);
  assert.equal(store.get(second, "alice").workspace_removed, true);
});

test("overlapping sweeps leave cleanup to the one already removing the worktree", async () => {
  const { c, repo } = await setup();
  const removals = holdRemovals(c);

  const due = () =>
    c.archives.records
      .dueForCleanup(
        new Date(Date.now() + ARCHIVE_CLEANUP_DELAY_MS).toISOString(),
      )
      .map((row) => row.task_id);

  const t = await completedTask(c, repo);
  await archiveTasks(c, [t.id]);
  const removing = cleanLater(c);
  await until(() => removals.held() === 1);
  await cleanLater(c);
  assert.deepEqual(due(), [t.id]);
  removals.release();
  await removing;
  await cleanLater(c);
  assert.deepEqual(due(), []);
});

test("startup cleans up archives that fell due while the service was stopped", async () => {
  const { c, store, repo } = await setup();
  const t = await completedTask(c, repo);
  vi.useFakeTimers({ toFake: ["Date"] });

  try {
    vi.setSystemTime(Date.now() - 2 * ARCHIVE_CLEANUP_DELAY_MS);
    await archiveTasks(c, [t.id]);
  } finally {
    vi.useRealTimers();
  }

  await c.recover();
  await until(() => store.get(t.id, "alice").workspace_removed === true);
});

test("shutdown waits for a worktree removal and stops archive cleanup", async () => {
  const provider = new TestProvider();
  const closeProvider = vi.fn(async () => {});
  provider.close = closeProvider;
  const { c, store, repo } = await setup(provider);
  const removals = holdRemovals(c);
  const closeStore = vi.spyOn(store, "close");

  const { id: first } = await completedTask(c, repo);
  const { id: second } = await completedTask(c, repo);

  await archiveTasks(c, [first, second]);
  const cleanup = cleanLater(c);
  await until(() => removals.held() === 1);
  const closing = c.close();

  // The removal still has to save the task, so the store stays open.
  await until(() => closeProvider.mock.calls.length === 1);
  assert.equal(closeStore.mock.calls.length, 0);
  removals.release();
  await Promise.all([closing, cleanup]);

  assert.equal(
    vi.mocked(c.workspaces.removeCleanWorktree).mock.calls.length,
    1,
  );
});

test("deletion removes task data, managed Git resources and selected sessions", async () => {
  const provider = new TestProvider();
  const { c, store, repo } = await setup(provider);

  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repo, ...args])
      .toString()
      .trim();

  const branches = () =>
    git("branch", "--list", "--format=%(refname:short)", "agent/*");

  const sessions: string[] = [];

  provider.deleteSession = async (t) => {
    sessions.push(t.id);
  };

  const t = await c.start("alice", input(repo, "[input]"), testHost);
  await until(() => !!store.get(t.id, "alice").pending_input);
  const stopped = store.get(t.id, "alice");
  assert.ok(stopped.workspace && existsSync(stopped.workspace));

  assert.equal(branches(), stopped.branch);

  assert.equal(git("for-each-ref", "refs/agent-tasks"), "");

  await assert.rejects(c.delete("bob", t.id), /not found/);
  assert.deepEqual(sessions, []);

  await c.send("alice", t.id, "Follow up", "user", { delivery: "queue" });

  await c.interrupt("alice", t.id);
  const preview = await c.taskDeletionPreview("alice", [t.id], true);

  const deleted = await c.delete("alice", t.id, true, preview.confirmation);
  assert.deepEqual(deleted, { status: "deleted", deleted_task_ids: [t.id] });

  assert.deepEqual(sessions, [t.id]);
  assert.throws(() => store.get(t.id, "alice"), /Task not found/);

  assert.equal(store.lastEventId(t.id), 0);

  assert.equal(existsSync(stopped.workspace), false);

  assert.equal(branches(), "");

  assert.equal(git("for-each-ref", "refs/agent-tasks").includes(t.id), false);
});

test("tasks without a recorded session leave session deletion available for the rest", async () => {
  const fixture = new TestProvider();
  const { c, store, repo } = await setup(fixture);
  const sessions: string[] = [];
  const verify = fixture.sessionDeletionStatus.bind(fixture);

  fixture.deleteSession = async (t) => {
    sessions.push(t.id);
  };

  const stopped = async () => {
    const task = await c.start("alice", input(repo, "[input]"), testHost);
    await until(() => !!store.get(task.id, "alice").pending_input);
    await c.interrupt("alice", task.id);

    return store.get(task.id, "alice");
  };

  const recorded = await stopped();
  const unrecorded = await stopped();
  delete unrecorded.session_id;
  store.save(unrecorded);
  const selection = [recorded.id, unrecorded.id];
  const preview = await c.taskDeletionPreview("alice", selection, true);

  assert.equal(preview.sessionDeletion.available, true);
  assert.ok(preview.confirmation);

  const target = (id: string) => preview.tasks.find((task) => task.id === id);

  assert.ok(target(recorded.id)?.session);
  assert.equal(target(unrecorded.id)?.sessionRecorded, false);

  // An unverified session still blocks the batch and names its task.
  fixture.sessionDeletionStatus = async (task) =>
    task.id === recorded.id
      ? { available: false, message: "Unverified." }
      : verify(task);

  assert.deepEqual(
    (await c.taskDeletionPreview("alice", selection, true)).sessionDeletion,
    { available: false, message: `Unverified. Task: ${recorded.title}` },
  );

  fixture.sessionDeletionStatus = verify;
  await c.delete("alice", selection, true, preview.confirmation);
  assert.deepEqual(sessions, [recorded.id]);
  assert.deepEqual(store.list("alice", {}), []);
});

test("deletion reserves a running task and finishes before shutdown", async () => {
  const provider = new TestProvider();
  const { c, store, repo, db } = await setup(provider);
  const { id } = await c.start("alice", input(repo, "[input]"), testHost);
  await until(() => !!store.get(id, "alice").pending_input);
  const preview = await c.taskDeletionPreview("alice", [id], true);

  const remove = vi
    .spyOn(provider, "deleteSession")
    .mockImplementationOnce(async () => {
      assert.equal(c.idle(), false);

      await assert.rejects(
        c.send("alice", id, "Resume", "user"),
        /being deleted/,
      );

      await assert.rejects(
        c.send("alice", id, "Resume", "user", { delivery: "queue" }),
        /being deleted/,
      );

      await assert.rejects(
        c.archives.set("alice", [id], true),
        /being deleted/,
      );

      await assert.rejects(c.interrupt("alice", id), /being deleted/);
      await assert.rejects(c.delete("alice", id), /being deleted/);
    });

  // Shutdown can begin before the deletion reaches the running worker.
  const deletion = c.delete("alice", id, true, preview.confirmation);
  await Promise.all([deletion, c.close()]);
  assert.equal(remove.mock.calls.length, 1);

  const reopened = new Store(db);

  try {
    assert.throws(() => reopened.get(id, "alice"), /not found/);
  } finally {
    reopened.close();
  }
});

test("a follow-up already awaiting project validation cannot resurrect a deleted task", async () => {
  const { c, store, repo } = await setup();
  const pending = Promise.withResolvers<void>();
  const validating = Promise.withResolvers<void>();

  try {
    const task = await c.start("alice", input(repo, "[input]"), testHost);
    await until(() => !!store.get(task.id, "alice").pending_input);
    await c.interrupt("alice", task.id);

    c.projects = {
      resolve: async () => {
        validating.resolve();
        await pending.promise;
      },
    } as unknown as typeof c.projects;

    const continuation = c.send("alice", task.id, "Continue", "user");
    // Attach the rejection assertion before cleanup can make filesystem checks fail.
    const rejected = assert.rejects(continuation, /not found|removed|ENOENT/);
    await validating.promise;
    await c.delete("alice", task.id);
    pending.resolve();
    await rejected;
    assert.throws(() => store.get(task.id, "alice"), /not found/);
  } finally {
    pending.resolve();
  }
});

test("deleting a task keeps a worktree outside the managed folder and its branch", async () => {
  const { c, store, repo, dir } = await setup();

  const moved = await completedTask(c, repo);
  const outside = join(dir, "outside-worktree");
  assert.ok(moved.workspace);

  execFileSync("git", [
    "-C",
    repo,
    "worktree",
    "move",
    moved.workspace,
    outside,
  ]);

  moved.workspace = outside;
  store.save(moved);

  const preview = await c.taskDeletionPreview("alice", [moved.id], false);

  assert.deepEqual(preview.tasks[0]?.retainedWorktree, {
    worktree: outside,
    branch: moved.branch,
  });

  await c.delete("alice", moved.id, false, preview.confirmation);
  assert.throws(() => store.get(moved.id, "alice"), /not found/);
  assert.equal(existsSync(outside), true);
  await assertBranchExists(moved);
});

test("changed worktree targets refuse reviewed deletion and keep repurposed checkouts", async () => {
  const { c, store, repo } = await setup();

  const stopped = await completedTask(c, repo);
  const { workspace, branch } = stopped;
  assert.ok(workspace && branch);
  const reviewed = await c.workspaces.deletion(stopped);

  commitEmpty(workspace, "new branch tip");

  await assert.rejects(
    c.workspaces.discard(stopped, reviewed.version),
    /Worktree or branch changed/,
  );

  assert.equal(existsSync(workspace), true);
  await assertBranchExists(stopped);

  execFileSync("git", ["-C", workspace, "checkout", "-qb", "user-work"]);

  await assert.rejects(
    c.delete("alice", stopped.id),
    /different branch or repository/,
  );

  const kept = store.get(stopped.id, "alice").workspace;
  assert.ok(kept && existsSync(kept));
  await assertBranchExists(stopped);

  assert.equal(
    execFileSync("git", ["-C", workspace, "branch", "--show-current"])
      .toString()
      .trim(),
    "user-work",
  );

  execFileSync("git", ["-C", workspace, "checkout", "-q", branch]);

  const approved = await c.workspaces.deletion(stopped);
  const inspect = c.workspaces.deletion.bind(c.workspaces);

  const inspection = vi
    .spyOn(c.workspaces, "deletion")
    .mockImplementationOnce(async (target) => {
      const resources = await inspect(target);
      commitEmpty(workspace, "new work during cleanup");

      return resources;
    });

  try {
    await assert.rejects(
      c.workspaces.discard(stopped, approved.version),
      /branch changed during cleanup/,
    );

    assert.equal(existsSync(workspace), false);
    await assertBranchExists(stopped);
  } finally {
    inspection.mockRestore();
  }
});
