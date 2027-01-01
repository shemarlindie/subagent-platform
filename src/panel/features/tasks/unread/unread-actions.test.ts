import assert from "node:assert/strict";

import { expect, test } from "vitest";

import type {
  ReadResult,
  ReadState,
} from "../../../../core/shared/tasks/conversation/unread.ts";
import {
  deferred,
  readResult,
  task as taskFixture,
} from "../../../app/state/controller-test-harness.ts";
import type { Task } from "../../../app/state/types.ts";
import type { UndoEntry } from "../../../app/state/undo-history.ts";
import { setupTaskActions } from "../controls/task-actions-test-harness.ts";

const task = ({ id, ...patch }: Partial<Task> & { id: string }): Task => ({
  ...taskFixture(id),
  ...patch,
});

const sent = (task_id: string, read: boolean, event_id?: number) =>
  ["set_tasks_read", { changes: [{ task_id, read, event_id }] }] as const;

const saved = (task_id: string, state: ReadState): ReadResult => ({
  tasks: [{ task_id, ...state }],
  skipped: [],
});

function setup(tasks: Task[], selected?: string) {
  const { actions, context, entries } = setupTaskActions(async (_name, args) =>
    readResult(args),
  );

  context.patch({ tasks, selected });
  const { snapshot, tool } = context;

  const unread = () =>
    snapshot()
      .tasks.filter((task) => task.unread)
      .map((task) => task.id);

  return { actions: actions.unread, tool, unread, entries, snapshot };
}

test("reading sends each Chat cursor once per visit, and again after a failure", async () => {
  const open = task({ id: "a", unread: true, read_through: 2 });
  const { actions, tool, snapshot } = setup([open]);
  tool.mockRejectedValueOnce(new Error("offline"));

  await actions.readThrough(open, 4);
  assert.deepEqual(snapshot().tasks, [open]);

  const reading = actions.readThrough(open, 4);
  // Scrolling to the end again doesn't repeat a read still being saved.
  actions.release(open.id);
  await actions.readThrough(open, 4);
  await reading;
  await actions.readThrough(task({ id: "a" }), 5);

  expect(tool.mock.calls).toEqual([sent("a", true, 4), sent("a", true, 4)]);
  assert.deepEqual(snapshot().tasks, [task({ id: "a" })]);

  // Another panel can mark the same cursor unread before Chat opens again.
  actions.release(open.id);
  await actions.readThrough(open, 4);
  expect(tool).toHaveBeenCalledTimes(3);
});

test("a list fetch keeps the watched task read until Chat reads its new messages", async () => {
  const { actions, tool, unread } = setup([task({ id: "a" })], "a");

  const listed = [
    task({ id: "a", unread: true, read_through: 4 }),
    task({ id: "b", unread: true }),
  ];

  assert.deepEqual(actions.settle(listed), listed);

  actions.watch("a");
  // The list sees a newer reply before the previous read comes back.
  tool.mockResolvedValueOnce(saved("a", { unread: false, through: 4 }));
  const earlier = actions.readThrough(task({ id: "a", unread: true }), 4);
  const settled = actions.settle(listed);
  await earlier;
  assert.deepEqual(settled[0], task({ id: "a" }));
  assert.equal(settled[1], listed[1]);

  // Chat hasn't caught up with what another window read.
  await actions.readThrough(settled[0], 3);

  // A newer reply is already waiting when the service records this cursor.
  tool.mockResolvedValueOnce(saved("a", { unread: true, through: 6 }));
  await actions.readThrough(settled[0], 6);
  assert.deepEqual(unread(), []);
  await actions.readThrough(settled[0], 7);

  expect(tool.mock.calls).toEqual([
    sent("a", true, 4),
    sent("a", true, 6),
    sent("a", true, 7),
  ]);
});

test("a manual unread mark outlasts an earlier read, lists and automatic reads until the reader scrolls", async () => {
  const open = task({ id: "a", unread: true });
  const { actions, tool, unread } = setup([open], "a");
  const earlier = deferred<ReadResult>();
  tool.mockReturnValueOnce(earlier.promise);

  actions.watch(open.id);
  const reading = actions.readThrough(open, 4);
  const marking = actions.markUnreadFrom(open, 3);
  await actions.readThrough(open, 6);
  expect(tool).toHaveBeenCalledTimes(1);

  // The mark is saved only after the read, so the read can't clear it.
  earlier.resolve(saved("a", { unread: false, through: 4 }));
  await reading;
  assert.deepEqual(unread(), ["a"]);
  await marking;
  assert.deepEqual(unread(), ["a"]);

  const listed = [open];
  assert.equal(actions.settle(listed), listed);
  await actions.readThrough(open, 6);
  expect(tool.mock.calls).toEqual([sent("a", true, 4), sent("a", false, 3)]);

  actions.release("a");
  await actions.readThrough(open, 6);
  expect(tool).toHaveBeenLastCalledWith(...sent("a", true, 6));
});

test("marking read stops at the activity shown when chosen, as the list and service move on", async () => {
  const shown = task({ id: "a", unread: true, last_activity: 5 });

  const { actions, tool, unread, snapshot } = setup([
    { ...shown, last_activity: 6 },
  ]);

  tool.mockResolvedValue(saved("a", { unread: true, through: 5 }));
  await actions.markAllRead([shown]);

  expect(unread()).toEqual(["a"]);
  const [listed] = snapshot().tasks;
  assert.ok(listed);
  await actions.markRead(listed);

  expect(tool.mock.calls).toEqual([sent("a", true, 5), sent("a", true, 6)]);
});

test("the open task's dot and divider change at once, and a failure restores both", async () => {
  const open = task({ id: "a", unread: true, last_activity: 9 });
  const { actions, tool, snapshot, unread } = setup([open], "a");

  tool.mockRejectedValueOnce(new Error("offline"));
  await assert.rejects(actions.markUnreadFrom(open, 5), /offline/);
  assert.equal(snapshot().newMark, undefined);

  // Nothing holds the task unread, so reading it marks it read again.
  await actions.readThrough(open, 9);
  assert.deepEqual(unread(), []);

  await actions.markUnreadFrom(open, 5);
  const mark = snapshot().newMark;
  expect(mark).toMatchObject({ task: "a", through: 4 });

  const write = deferred<ReadResult>();
  tool.mockReturnValueOnce(write.promise);
  const marking = actions.markRead(open);
  assert.deepEqual(unread(), []);
  assert.equal(snapshot().newMark?.through, undefined);

  write.reject(new Error("offline"));
  await assert.rejects(marking, /offline/);
  assert.deepEqual(unread(), ["a"]);
  assert.equal(snapshot().newMark, mark);

  // The manual mark still holds off automatic reads until marking read works.
  await actions.readThrough(open, 9);
  assert.deepEqual(unread(), ["a"]);
  await actions.markRead(open);
  actions.watch(open.id);
  assert.equal(actions.settle([open])[0]?.unread, undefined);

  // A failure after the reader leaves brings no divider back.
  await actions.markUnreadFrom(open, 5);
  const previous = snapshot().newMark;
  tool.mockRejectedValueOnce(new Error("offline"));
  const late = actions.markRead(open);
  snapshot().selected = "b";
  await assert.rejects(late, /offline/);
  assert.notEqual(snapshot().newMark, previous);
});

test("undo puts each task back at its read point when the change ran", async () => {
  const open = task({ id: "a" });
  const other = task({ id: "b", unread: true, read_through: 7 });
  const { actions, tool, entries, snapshot } = setup([open, other], "a");
  snapshot().chat = { task: open.id, cursor: 9, items: [] };

  // Both later changes were chosen before the first one showed.
  await actions.markUnreadFrom(open, 5);
  await actions.markUnreadFrom(open, 7);
  await actions.markAllRead([open, other]);

  const [first, second, all] = entries as [UndoEntry, UndoEntry, UndoEntry];
  tool.mockClear();
  await all.undo();

  expect(tool).toHaveBeenLastCalledWith("set_tasks_read", {
    changes: [
      { task_id: "a", read: false, event_id: 7 },
      { task_id: "b", read: false, event_id: 8 },
    ],
  });

  await second.undo();
  expect(tool).toHaveBeenLastCalledWith(...sent("a", false, 5));

  // The first began read, so a reply after the cursor Chat showed stays unread.
  snapshot().chat = undefined;
  await first.undo();
  expect(tool).toHaveBeenLastCalledWith(...sent("a", true, 9));
});

test("a bulk change undoes and redoes only the tasks it changed", async () => {
  const a = task({ id: "a" });
  const b = task({ id: "b" });
  const { actions, tool, unread, entries } = setup([a, b]);

  // Another window deleted b.
  tool.mockResolvedValueOnce({
    ...saved("a", { unread: true, through: 9 }),
    skipped: ["b"],
  });

  const { failure } = await actions.setMany([a, b], false);
  expect(failure).toMatchObject({ count: 1 });
  assert.deepEqual(unread(), ["a"]);

  await entries[0]?.undo();
  expect(tool).toHaveBeenLastCalledWith(...sent("a", true, 0));

  await entries[0]?.redo();
  expect(tool).toHaveBeenLastCalledWith(...sent("a", false));
});
