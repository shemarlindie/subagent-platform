import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import { commitEmpty } from "../../../../../../tests/support/git.ts";
import { testHost } from "../../../../../../tests/support/helpers.ts";
import { Projects } from "../../projects/projects.ts";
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

  const setPrefix = (worktree_branch_prefix: string) =>
    c.settings.update(
      "alice",
      { set: { task: { worktree_branch_prefix } } },
      testHost,
    );

  assert.throws(() => setPrefix("a b/"));
  setPrefix("work/");
  const t = await completedTask(c, repo);
  const name = `investigate-${t.id.slice(5, 11)}`;
  assert.equal(t.branch, `work/${name}`);

  assert.equal(t.workspace, join(dir, "worktrees", name));

  await assertBranchExists(t);

  // Allowed characters can still form an invalid ref.
  setPrefix("a..b/");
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

test("bulk archive checks ownership, skips pending work and separates tasks already archived", async () => {
  const { c, store } = await setup();
  store.save(storageTask("done", "completed"));
  store.save(storageTask("failed", "failed"));

  // The root replied, and its child agents still run.
  store.save({
    ...storageTask("children", "running"),
    root_finished_at: "2026-01-01T00:00:00.000Z",
  });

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

  store.save({ ...storageTask("foreign", "completed"), owner: "bob" });
  await assert.rejects(archiveTasks(c, ["done", "foreign"]), /not found/);

  const skipped = [
    { task_id: "children", reason: "busy" },
    { task_id: "asking", reason: "waiting_for_input" },
    { task_id: "queued", reason: "messages_waiting" },
  ];

  const ids = ["done", "children", "asking", "queued"];

  expect(await archiveTasks(c, ids)).toMatchObject({
    task_ids: ["done"],
    unchanged: [],
    skipped,
  });

  expect(await archiveTasks(c, [...ids, "failed"])).toMatchObject({
    task_ids: ["failed"],
    unchanged: ["done"],
    skipped,
  });

  expect(await archiveTasks(c, ["done", "children"], false)).toMatchObject({
    task_ids: ["done"],
    unchanged: ["children"],
    skipped: [],
  });
});

test("archive cleanup releases pins and clean worktrees but keeps branches and unsaved work", async () => {
  const { c, store, repo } = await setup();
  const clean = await completedTask(c, repo);
  const dirty = await completedTask(c, repo);
  assert.ok(clean.workspace && dirty.workspace);
  const draft = join(dirty.workspace, "draft.txt");
  await writeFile(draft, "draft\n");

  const pin = () =>
    store.list("alice", {}).find((row) => row.task.id === clean.id)
      ?.pinPosition;

  c.pins.setPins("alice", [{ task_id: clean.id, pinned: true }]);
  await archiveTasks(c, [clean.id]);
  await archiveTasks(c, [clean.id], false);
  assert.equal(pin(), 0);
  assert.ok(existsSync(clean.workspace));

  const { cleanup } = await archiveTasks(c, [clean.id, dirty.id]);
  assert.deepEqual(cleanup?.worktrees, [clean.id, dirty.id]);
  await cleanLater(c);
  await archiveTasks(c, [clean.id], false);
  assert.equal(pin(), undefined);
  assert.equal(store.get(clean.id, "alice").workspace_removed, true);
  assert.ok(!existsSync(clean.workspace));
  await assertBranchExists(clean);
  assert.equal(store.get(dirty.id, "alice").workspace_removed, undefined);
  assert.ok(existsSync(draft));
});

test("an undo during a session archive leaves the session unarchived", async () => {
  const changes: boolean[] = [];
  const held = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();

  const provider = Object.assign(new TestProvider(), {
    async setSessionArchived(_task: unknown, archived: boolean) {
      changes.push(archived);

      if (changes.length === 1) {
        started.resolve();
        await held.promise;
      }
    },
  });

  const { c, store, repo } = await setup(provider);

  onTestFinished(() => held.resolve());
  const t = await completedTask(c, repo);
  const next = await completedTask(c, repo);
  const archiving = archiveTasks(c, [t.id]);
  await started.promise;
  const superseded = archiveTasks(c, [next.id]);
  await c.send("alice", next.id, "Continue", "parent");
  const undoing = archiveTasks(c, [t.id], false);

  await c.send("alice", t.id, "Continue", "parent");
  assert.equal(store.get(t.id, "alice").status, "queued");

  // The undo and the next turn wait for the native archive.
  assert.deepEqual(changes, [true]);
  held.resolve();
  await Promise.all([archiving, superseded, undoing]);
  // The queued archive of the other task was superseded by its message.
  assert.deepEqual(changes, [true, false]);
  await until(() => store.get(t.id, "alice").turn === 2);
});

/** Hold the next real Git removal before the service saves its result. */
function holdRemoval(c: Control) {
  const remove = c.workspaces.removeCleanWorktree.bind(c.workspaces);
  const removed = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  onTestFinished(() => held.resolve());

  vi.spyOn(c.workspaces, "removeCleanWorktree").mockImplementationOnce(
    async (task) => {
      const result = await remove(task);
      removed.resolve();
      await held.promise;

      return result;
    },
  );

  return { removed: removed.promise, release: held.resolve };
}

test("a worktree removal holds the task's next turn and its deletion until it finishes", async () => {
  const { c, store, repo } = await setup();

  const t = await completedTask(c, repo);
  const preview = await c.taskDeletionPreview("alice", [t.id], false);

  // Unarchiving and messaging the task during cleanup queues the turn.
  await archiveTasks(c, [t.id]);
  const first = holdRemoval(c);
  const cleanup = cleanLater(c);
  await first.removed;

  // A second sweep must leave the pending removal to the first.
  await cleanLater(c);

  assert.equal(
    c.archives.records.dueForCleanup(
      new Date(Date.now() + ARCHIVE_CLEANUP_DELAY_MS).toISOString(),
    ).length,
    1,
  );

  await c.send("alice", t.id, "Carry on", "user");
  assert.equal(store.get(t.id, "alice").status, "queued");

  // The removal makes the earlier preview stale, so deletion fails after
  // holding the task, and the queued turn still starts.
  const staleDeletion = c.delete("alice", t.id, false, preview.confirmation);
  first.release();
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
  const second = holdRemoval(c);
  const removing = cleanLater(c);
  await second.removed;
  const deleting = c.delete("alice", t.id);
  second.release();
  await Promise.all([removing, deleting]);
  assert.equal(discard.mock.calls[0]?.[0].workspace_removed, true);
  assert.equal(store.find(t.id, "alice"), undefined);
});

test("cleanup skips deleted and rearchived tasks and continues with the next worktree", async () => {
  const { c, store, repo } = await setup();
  const { id: first } = await completedTask(c, repo);
  const { id: deleted } = await completedTask(c, repo);
  const { id: renewed } = await completedTask(c, repo);
  const { id: last } = await completedTask(c, repo);

  // Cleanup visits the oldest archive first.
  onTestFinished(() => void vi.useRealTimers());

  for (const id of [first, deleted, renewed, last]) {
    vi.setSystemTime(Date.now() + 1);
    await archiveTasks(c, [id]);
  }

  const removal = holdRemoval(c);
  const cleanup = cleanLater(c);
  await removal.removed;
  await c.delete("alice", deleted);
  await archiveTasks(c, [renewed], false);
  vi.setSystemTime(Date.now() + 1);
  // Only the unarchived task gets a new deadline.
  await archiveTasks(c, [renewed, last]);
  removal.release();
  await cleanup;

  assert.equal(store.get(first, "alice").workspace_removed, true);
  assert.equal(store.find(deleted, "alice"), undefined);
  assert.equal(store.get(renewed, "alice").workspace_removed, undefined);
  assert.equal(store.get(last, "alice").workspace_removed, true);

  assert.deepEqual(
    c.archives.records
      .dueForCleanup(new Date().toISOString())
      .map((row) => row.task_id),
    [renewed],
  );

  await cleanArchivedTasks(c, Date.now() + ARCHIVE_CLEANUP_DELAY_MS - 1);
  assert.equal(store.get(renewed, "alice").workspace_removed, undefined);
  await cleanLater(c);
  assert.equal(store.get(renewed, "alice").workspace_removed, true);
});

test("startup catches up on overdue archives and shutdown waits for only the current removal", async () => {
  const provider = new TestProvider();
  const { c, store, repo, db } = await setup(provider);
  const first = await completedTask(c, repo);
  const second = await completedTask(c, repo);
  await archiveTasks(c, [first.id, second.id]);

  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime(Date.now() + ARCHIVE_CLEANUP_DELAY_MS);
  const removal = holdRemoval(c);
  await c.recover();
  await removal.removed;

  const closeProvider = vi.spyOn(provider, "close");
  const closing = c.close();
  await until(() => closeProvider.mock.calls.length === 1);
  assert.ok(store.database.client.isOpen);
  removal.release();
  await closing;

  const reopened = new Store(db);
  onTestFinished(() => reopened.close());

  const removed = [first, second].filter(
    (task) => reopened.get(task.id, "alice").workspace_removed,
  );

  assert.equal(removed.length, 1);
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

  const sessions = vi.spyOn(provider, "deleteSession");

  const t = await c.start("alice", input(repo, "[input]"), testHost);
  await until(() => !!store.get(t.id, "alice").pending_input);
  const stopped = store.get(t.id, "alice");
  assert.ok(stopped.workspace && existsSync(stopped.workspace));

  assert.equal(branches(), stopped.branch);

  assert.equal(git("for-each-ref", "refs/agent-tasks"), "");

  await assert.rejects(c.delete("bob", t.id), /not found/);
  assert.equal(sessions.mock.calls.length, 0);

  await c.send("alice", t.id, "Follow up", "user", { delivery: "queue" });

  await c.interrupt("alice", t.id);
  const preview = await c.taskDeletionPreview("alice", [t.id], true);

  const deleted = await c.delete("alice", t.id, true, preview.confirmation);
  assert.deepEqual(deleted, { status: "deleted", deleted_task_ids: [t.id] });

  assert.deepEqual(
    sessions.mock.calls.map(([task]) => task.id),
    [t.id],
  );

  assert.throws(() => store.get(t.id, "alice"), /Task not found/);

  assert.equal(store.lastEventId(t.id), 0);

  assert.equal(existsSync(stopped.workspace), false);

  assert.equal(branches(), "");

  assert.equal(git("for-each-ref", "refs/agent-tasks").includes(t.id), false);
});

test("tasks without a recorded session leave session deletion available for the rest", async () => {
  const fixture = new TestProvider();
  const { c, store, repo } = await setup(fixture);
  const sessions = vi.spyOn(fixture, "deleteSession");
  const recorded = await completedTask(c, repo);
  const unrecorded = await completedTask(c, repo);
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
  vi.spyOn(fixture, "sessionDeletionStatus").mockResolvedValueOnce({
    available: false,
    message: "Unverified.",
  });

  assert.deepEqual(
    (await c.taskDeletionPreview("alice", selection, true)).sessionDeletion,
    { available: false, message: `Unverified. Task: ${recorded.title}` },
  );

  await c.delete("alice", selection, true, preview.confirmation);

  assert.deepEqual(
    sessions.mock.calls.map(([task]) => task.id),
    [recorded.id],
  );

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

  onTestFinished(() => reopened.close());
  assert.throws(() => reopened.get(id, "alice"), /not found/);
});

test("a follow-up already awaiting project validation cannot resurrect a deleted task", async () => {
  const { c, store, repo } = await setup();
  const { id } = await completedTask(c, repo);
  c.projects = new Projects(store.database, c.workspaces);
  const pending = Promise.withResolvers<string>();
  onTestFinished(() => pending.resolve(repo));

  const validation = vi
    .spyOn(c.projects, "resolve")
    .mockReturnValueOnce(pending.promise);

  const continuation = c.send("alice", id, "Continue", "user");
  const rejected = assert.rejects(continuation, /not found|removed|ENOENT/);
  await until(() => validation.mock.calls.length === 1);
  await c.delete("alice", id);
  pending.resolve(repo);
  await rejected;
  assert.throws(() => store.get(id, "alice"), /not found/);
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

  vi.spyOn(c.workspaces, "deletion").mockImplementationOnce(async (target) => {
    const resources = await inspect(target);
    commitEmpty(workspace, "new work during cleanup");

    return resources;
  });

  await assert.rejects(
    c.workspaces.discard(stopped, approved.version),
    /branch changed during cleanup/,
  );

  assert.equal(existsSync(workspace), false);
  await assertBranchExists(stopped);
});
