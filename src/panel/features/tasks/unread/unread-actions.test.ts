import assert from "node:assert/strict";

import { expect, test } from "vitest";

import type {
  ReadChange,
  ReadResult,
  ReadState,
} from "../../../../core/shared/tasks/conversation/unread.ts";
import {
  deferred,
  task as taskFixture,
} from "../../../app/state/controller-test-harness.ts";
import type { Task } from "../../../app/state/types.ts";
import type { UndoEntry } from "../../../app/state/undo-history.ts";
import { setupTaskActions } from "../controls/task-actions-test-harness.ts";

const task = ({ id, ...patch }: Partial<Task> & { id: string }): Task => ({
  ...taskFixture(id),
  ...patch,
});

/** The call that saves one task's mark, and the service's answer to it. */
const sent = (task_id: string, read: boolean, event_id?: number) =>
  ["set_tasks_read", { changes: [{ task_id, read, event_id }] }] as const;

const saved = (task_id: string, state: ReadState): ReadResult => ({
  tasks: [{ task_id, ...state }],
  skipped: [],
});

function setup(tasks: Task[], selected?: string) {
  const { actions, context, entries } = setupTaskActions(
    async (_name, args) => ({
      tasks: (args.changes as ReadChange[]).map(
        ({ task_id, read, event_id }) => ({
          task_id,
          unread: !read,
          through: read || !event_id ? 9 : event_id - 1,
        }),
      ),
      skipped: [],
    }),
  );

  context.patch({ tasks, selected });
  const { snapshot, tool } = context;

  const unread = () =>
    snapshot()
      .tasks.filter((task) => task.unread)
      .map((task) => task.id);

  return { actions: actions.unread, tool, unread, entries, snapshot };
}

test("reading sends each Chat cursor once per visit, and only for an unread task", async () => {
  const open = task({ id: "a", unread: true });
  const { actions, tool, unread } = setup([open]);

  await actions.readThrough(open, 4);
  await actions.readThrough(open, 4);
  await actions.readThrough(task({ id: "a" }), 5);

  expect(tool.mock.calls).toEqual([sent("a", true, 4)]);

  assert.deepEqual(unread(), []);

  // Another panel can mark the same cursor unread before Chat opens again.
  actions.release(open.id);
  await actions.readThrough(open, 4);
  expect(tool).toHaveBeenCalledTimes(2);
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

test("a manual unread mark survives lists and automatic reads until the reader scrolls", async () => {
  const open = task({ id: "a" });
  const { actions, tool, unread } = setup([open], "a");

  actions.watch(open.id);
  await actions.markUnread(open);
  assert.deepEqual(unread(), ["a"]);

  const listed = [task({ id: "a", unread: true })];
  assert.equal(actions.settle(listed), listed);
  await actions.readThrough({ ...open, unread: true }, 4);
  assert.equal(tool.mock.calls.length, 1);

  actions.release("a");
  await actions.readThrough({ ...open, unread: true }, 4);

  expect(tool.mock.calls.at(-1)).toEqual(sent("a", true, 4));
});

test.for(["away", "back"])(
  "manual unread waits for all earlier reads with the reader %s",
  async (reader) => {
    const open = task({ id: "a" });
    const { actions, tool, unread, snapshot } = setup([open], "a");
    const earlier = deferred<ReadResult>();
    const later = deferred<ReadResult>();
    tool.mockReturnValueOnce(earlier.promise);
    tool.mockReturnValueOnce(later.promise);
    actions.watch(open.id);
    const listed = { ...open, unread: true as const, read_through: 2 };
    actions.settle([listed]);
    const first = actions.readThrough(open, 4);
    const second = actions.readThrough(open, 6);

    tool.mockResolvedValueOnce(saved("a", { unread: true, through: 6 }));
    const manual = actions.markUnread(open);
    expect(unread()).toEqual([open.id]);
    actions.release(open.id);
    actions.watch(reader === "back" ? open.id : undefined);
    await actions.readThrough(listed, 6);
    later.resolve(saved("a", { unread: false, through: 6 }));
    await second;
    expect(tool).toHaveBeenCalledTimes(2);
    earlier.reject(new Error("offline"));
    await first;
    await manual;

    expect(tool.mock.calls.slice(2)).toEqual([sent(open.id, false)]);

    if (reader === "away") {
      expect(unread()).toEqual([open.id]);
      expect(snapshot().tasks[0]?.read_through).toBe(6);
    } else {
      // Returning to the end clears the manual flag even at the same cursor.
      expect(unread()).toEqual([]);
      await actions.readThrough(open, 6);

      expect(tool).toHaveBeenLastCalledWith(...sent(open.id, true, 6));
    }
  },
);

test("reading a displayed page leaves a later arrival unread", async () => {
  const open = task({ id: "a", unread: true, read_through: 2 });
  const { actions, tool, unread } = setup([open], "a");
  tool.mockResolvedValueOnce(saved("a", { unread: true, through: 4 }));
  await actions.markRead(open, 4);

  expect(tool).toHaveBeenCalledWith(...sent("a", true, 4));

  assert.deepEqual(unread(), ["a"]);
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

test("marking the open task read clears its dot and divider together and restores both on failure", async () => {
  const open = task({
    id: "a",
    unread: true,
    read_through: 2,
    last_activity: 9,
  });

  const { actions, tool, snapshot, unread } = setup(
    [open, task({ id: "b" })],
    "a",
  );

  await actions.markUnreadFrom(open, 5);
  const mark = snapshot().newMark;

  // Another task leaves the open task's divider alone.
  await actions.markRead(task({ id: "b", unread: true }));
  assert.equal(snapshot().newMark, mark);

  const write = deferred<ReadResult>();
  tool.mockReturnValueOnce(write.promise);
  const marking = actions.markRead(open);
  assert.deepEqual(unread(), []);
  assert.equal(snapshot().newMark?.through, undefined);
  write.reject(new Error("offline"));
  await assert.rejects(marking, /offline/);
  assert.deepEqual(unread(), ["a"]);
  assert.equal(snapshot().newMark, mark);

  await actions.markRead(open);

  assert.deepEqual(snapshot().newMark, {
    task: "a",
    through: undefined,
    revision: 2,
  });

  await actions.markUnreadFrom(open, 5);
  await actions.markAllRead([open]);

  assert.deepEqual(snapshot().newMark, {
    task: "a",
    through: undefined,
    revision: 4,
  });
});

test("a failed read mark stays quiet and is sent again on the next reading", async () => {
  const open = task({ id: "a", unread: true });
  const { actions, tool, unread } = setup([open]);
  tool.mockRejectedValueOnce(new Error("offline"));

  await actions.readThrough(open, 4);
  assert.deepEqual(unread(), ["a"]);

  await actions.readThrough(open, 4);
  assert.equal(tool.mock.calls.length, 2);
  assert.deepEqual(unread(), []);
});

test("the list takes the service's marker, so a task reopened later divides at the right place", async () => {
  const open = task({ id: "a", unread: true, read_through: 2 });
  const { actions, snapshot } = setup([open], "a");

  await actions.readThrough(open, 9);
  assert.deepEqual(snapshot().tasks[0], task({ id: "a" }));

  await actions.markUnread(task({ id: "a" }));

  assert.deepEqual(
    snapshot().tasks[0],
    task({ id: "a", unread: true, read_through: 9 }),
  );
});

test("marking unread from a message moves the divider at once, and back if the service fails", async () => {
  const open = task({ id: "a", unread: true, read_through: 2 });
  const { actions, tool, snapshot } = setup([open], "a");
  const write = deferred<ReadResult>();
  tool.mockReturnValueOnce(write.promise);

  const marking = actions.markUnreadFrom(open, 5);
  assert.deepEqual(snapshot().newMark, { task: "a", through: 4, revision: 1 });

  write.reject(new Error("offline"));
  await assert.rejects(marking, /offline/);
  assert.equal(snapshot().newMark, undefined);

  // The failed mark no longer holds the task, so reading it marks it read again.
  await actions.readThrough(open, 6);

  expect(tool.mock.calls.at(-1)).toEqual(sent("a", true, 6));
});

test.for(["watching", "away"])(
  "undoing unread from a reply stops at the original cursor with the reader %s",
  async (reader) => {
    const open = task({ id: "a" });
    const { actions, entries, tool, snapshot, unread } = setup([open], "a");
    snapshot().chat = { task: open.id, cursor: 9, items: [] };
    await actions.markUnreadFrom(open, 5);

    if (reader === "watching") actions.watch(open.id);
    else snapshot().chat = undefined;
    tool.mockResolvedValueOnce(saved("a", { unread: true, through: 9 }));
    await entries[0]?.undo();

    expect(tool).toHaveBeenLastCalledWith(...sent(open.id, true, 9));

    expect(unread()).toEqual(reader === "watching" ? [] : [open.id]);
  },
);

test("undoing mark read puts the task back unread from its read point, with the open task's divider", async () => {
  const open = task({
    id: "a",
    title: "Parser",
    unread: true,
    read_through: 4,
  });

  const { actions, tool, entries, snapshot } = setup([open], "a");

  await actions.markRead(open);
  const [entry] = entries;
  assert.ok(entry);

  expect(entry.label).toBe("Marked “Parser” read");
  await entry.undo();

  expect(tool).toHaveBeenLastCalledWith(...sent("a", false, 5));

  expect(snapshot().newMark).toMatchObject({ task: "a", through: 4 });
  // Reading the open task doesn't mark it read again at once.
  const [current] = snapshot().tasks;
  assert.ok(current);
  await actions.readThrough(current, 9);
  expect(tool).toHaveBeenCalledTimes(2);
});

test("undoing mark unread on a task without newer replies marks it read again, and mark all read undoes each task", async () => {
  const quiet = task({ id: "q", title: "Quiet" });
  const a = task({ id: "a", unread: true, read_through: 2 });
  const b = task({ id: "b", unread: true, read_through: 7 });
  const { actions, tool, entries } = setup([quiet, a, b]);

  await actions.markUnread(quiet);
  await actions.markAllRead([a, b]);

  const [unmark, all] = entries as [UndoEntry, UndoEntry];

  expect(all).toMatchObject({ label: "Marked 2 tasks read", toast: true });
  tool.mockClear();
  await all.undo();

  expect(tool.mock.calls).toEqual([
    [
      "set_tasks_read",
      {
        changes: [
          { task_id: "a", read: false, event_id: 3 },
          { task_id: "b", read: false, event_id: 8 },
        ],
      },
    ],
  ]);

  tool.mockClear();
  await unmark.undo();

  expect(tool.mock.calls).toEqual([sent("q", true, 0)]);
});

test("bulk mark-unread undo preserves new replies and redo excludes failed targets", async () => {
  const a = task({ id: "a" });
  const b = task({ id: "b" });
  const { actions, tool, unread, entries } = setup([a, b]);
  let newest = 9;
  let cursor = newest;

  // Another window deleted b.
  tool.mockImplementation(async (_name, args) => {
    const [change] = args.changes as ReadChange[];
    assert.ok(change);
    if (change.read) cursor = Math.max(cursor, change.event_id);

    return {
      ...saved("a", {
        unread: !change.read || cursor < newest,
        through: cursor,
      }),
      skipped: (args.changes as ReadChange[])
        .map(({ task_id }) => task_id)
        .filter((id) => id === "b"),
    };
  });

  const { failure } = await actions.setMany([a, b], false);
  expect(failure).toMatchObject({ count: 1 });
  assert.deepEqual(unread(), ["a"]);

  const [entry] = entries;
  assert.ok(entry);
  newest++;
  await entry.undo();
  assert.deepEqual(unread(), ["a"]);
  assert.equal(cursor, 9);
  assert.equal(await entry.redo(), undefined);
});

test("a failed bulk undo restores the open task's divider and lets reading resume", async () => {
  const open = task({ id: "a", unread: true, read_through: 2 });
  const other = task({ id: "b", unread: true, read_through: 3 });

  const { actions, tool, unread, entries, snapshot } = setup(
    [open, other],
    "a",
  );

  await actions.setMany([open, other], true);
  const previous = snapshot().newMark;
  const [entry] = entries;
  assert.ok(entry);

  tool.mockResolvedValueOnce({
    ...saved("b", { unread: true, through: 3 }),
    skipped: ["a"],
  });

  expect(await entry.undo()).toMatchObject({ warning: expect.any(String) });
  expect(unread()).toEqual(["b"]);
  expect(snapshot().newMark).toBe(previous);

  await actions.readThrough(open, 8);

  expect(tool).toHaveBeenLastCalledWith(...sent("a", true, 8));
});

test("a bulk mark read releases an open task marked unread only once it succeeds", async () => {
  const open = task({ id: "a", last_activity: 8 });
  const { actions, tool, snapshot } = setup([open], "a");
  await actions.markUnreadFrom(open, 5);

  const [unread] = snapshot().tasks;
  assert.ok(unread?.unread);
  const divider = snapshot().newMark;

  tool.mockRejectedValueOnce(new Error("offline"));
  const outcome = await actions.setMany([unread], true);

  expect(outcome.failure?.count).toBe(1);
  expect(snapshot().newMark).toBe(divider);
  // Still held, so reading in Chat sends nothing.
  await actions.readThrough(unread, 9);

  expect(tool).toHaveBeenLastCalledWith(...sent("a", true, 8));

  await actions.setMany([unread], true);
  // Released, so a fetch with new replies keeps the watched task read.
  actions.watch("a");
  expect(actions.settle([unread])[0]?.unread).toBeUndefined();
});

test("undo restores the read state a task had when the change ran", async () => {
  const open = task({ id: "a", unread: true, read_through: 2 });
  const { actions, tool, entries } = setup([open], "a");
  await actions.markUnreadFrom(open, 5);

  // A change that waited its turn starts from the first one's result.
  await actions.markUnreadFrom(open, 7);

  tool.mockClear();
  await entries[1]?.undo();

  expect(tool).toHaveBeenCalledWith(...sent("a", false, 5));
});
