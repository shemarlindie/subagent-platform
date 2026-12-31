import { assert, expect, onTestFinished, test, vi } from "vitest";

import { SendRejectedError } from "../../../../core/shared/tasks/conversation/send-errors.ts";
import {
  deferred,
  flush,
  task,
} from "../../../app/state/controller-test-harness.ts";
import type { Task } from "../../../app/state/types.ts";
import { setupTaskActions as setup } from "./task-actions-test-harness.ts";

function useFakeTimers() {
  vi.useFakeTimers();

  onTestFinished(() => {
    vi.useRealTimers();
  });
}

const question: Task = {
  ...task("task-1"),
  pending_input: {
    id: "request-1",
    tool: "AskUserQuestion",
    kind: "question",
    input: { questions: [] },
  },
};

test("a busy task refuses a message and ignores repeated answers", async () => {
  const { actions, context } = setup();
  context.patch({ busy: true });

  expect(await actions.sendMessage(task("task-1"), "Hi", "queue")).toBe(
    "Wait for the last action.",
  );

  expect(await actions.answer(question, { Pick: "A" })).toBeUndefined();
  expect(context.tool).not.toHaveBeenCalled();
});

test("a send confirms before a slow refresh and stays sent if the refresh fails", async () => {
  const write = deferred<void>();
  const refresh = deferred<void>();
  const { actions, context, busyChanges } = setup(() => write.promise);
  context.refresh.mockReturnValue(refresh.promise);
  const completed = vi.fn();
  const sending = actions.sendMessage(task("task-1"), "Hi", "queue");
  void sending.then(completed);

  await flush();
  expect(completed).not.toHaveBeenCalled();
  expect(context.refresh).not.toHaveBeenCalled();
  expect(busyChanges).toEqual([true]);

  write.resolve();
  await flush();
  expect(completed).toHaveBeenCalledWith(undefined);
  expect(context.refresh).toHaveBeenCalledOnce();
  expect(busyChanges).toEqual([true, false]);

  const failure = new Error("Refresh unavailable");
  refresh.reject(failure);
  await flush();
  expect(context.report).toHaveBeenCalledWith(failure);
  expect(context.tool).toHaveBeenCalledOnce();
});

test("unconfirmed sends retain their request ID and delivery until acknowledged", async () => {
  const { actions, context } = setup();
  context.tool.mockRejectedValueOnce(new Error("Connection lost"));

  expect(await actions.sendMessage(task("task-1"), "Hi", "queue")).toBe(
    "Connection lost. Delivery could not be confirmed. Your draft is kept. Retry the same message to safely check or complete delivery.",
  );

  const original = context.tool.mock.calls[0];
  await actions.sendMessage(task("task-1"), "Hi", "steer");
  expect(context.tool.mock.calls[1]).toEqual(original);

  await actions.sendMessage(task("task-1"), "Hi", "steer");
  expect(context.tool.mock.calls[2]).not.toEqual(original);
  expect(context.tool.mock.calls[2]?.[1]).toMatchObject({ delivery: "steer" });
});

test("confirmed send rejection releases its request ID and delivery", async () => {
  const { actions, context } = setup();

  context.tool.mockRejectedValueOnce(
    new SendRejectedError("Worker is waiting for input"),
  );

  expect(await actions.sendMessage(task("task-1"), "Hi", "steer")).toBe(
    "Worker is waiting for input",
  );

  const original = context.tool.mock.calls[0]?.[1];
  await actions.sendMessage(task("task-1"), "Hi", "queue");
  const retried = context.tool.mock.calls[1]?.[1];
  expect(retried).toMatchObject({ delivery: "queue", message: "Hi" });
  expect(retried?.request_id).not.toBe(original?.request_id);
});

test("request IDs distinguish task and message", async () => {
  const { actions, context } = setup(async () => {
    throw new Error("Connection lost");
  });

  await actions.sendMessage(task("task-1"), "Hi", "queue");
  await actions.sendMessage(task("task-2"), "Hi", "queue");
  await actions.sendMessage(task("task-1"), "Changed", "queue");

  expect(
    new Set(context.tool.mock.calls.map((call) => call[1]?.request_id)).size,
  ).toBe(3);
});

test("a timed-out send and its retry finish independently and report both outcomes", async () => {
  useFakeTimers();
  const original = deferred<void>();
  const retry = deferred<void>();
  const { actions, context, busyChanges } = setup(() => original.promise);
  const sending = actions.sendMessage(task("task-1"), "Hi", "queue");

  await vi.advanceTimersByTimeAsync(30000);
  expect(await sending).toContain("Delivery could not be confirmed");
  expect(busyChanges).toEqual([true, false]);

  expect(vi.getTimerCount()).toBe(0);
  context.tool.mockReturnValueOnce(retry.promise);
  const retrying = actions.sendMessage(task("task-1"), "Hi", "steer");
  expect(context.tool.mock.calls[1]).toEqual(context.tool.mock.calls[0]);
  await vi.advanceTimersByTimeAsync(250);
  original.resolve();
  await flush();
  expect(busyChanges).toEqual([true, false, true]);
  expect(context.refresh).not.toHaveBeenCalled();

  retry.resolve();
  await retrying;
  expect(busyChanges).toEqual([true, false, true, false]);

  // Both attempts report once, after their own response, with the same request ID.
  expect(context.tool).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(5000);
  expect(context.tool).toHaveBeenCalledTimes(3);
  const request_id = context.tool.mock.calls[0]?.[1].request_id;
  expect(request_id).toMatch(/^[0-9a-f]{32}$/);

  const record = {
    operation: "app_send_message",
    request_id,
    outcome: "success",
  };

  expect(context.tool).toHaveBeenLastCalledWith("app_record_timing", {
    records: [
      { ...record, duration_ms: 30250, ui_timed_out: true },
      { ...record, duration_ms: 250, ui_timed_out: false },
    ],
  });

  expect(vi.getTimerCount()).toBe(0);
});

test("the call outcome after a timeout ends the retry identity once", async () => {
  useFakeTimers();
  const late = deferred<void>();
  const delivered = vi.fn();
  const { actions, context } = setup(() => late.promise);
  const sending = actions.sendMessage(task("task-1"), "Hi", "queue", delivered);

  await vi.advanceTimersByTimeAsync(30000);
  await sending;
  expect(delivered).not.toHaveBeenCalled();

  late.reject(new SendRejectedError("Task was deleted"));
  await flush();
  expect(delivered).not.toHaveBeenCalled();

  context.tool.mockResolvedValue(undefined);
  await actions.sendMessage(task("task-1"), "Hi", "steer", delivered);
  expect(context.tool.mock.calls[1]?.[1]).toMatchObject({ delivery: "steer" });

  expect(context.tool.mock.calls[1]?.[1]?.request_id).not.toBe(
    context.tool.mock.calls[0]?.[1]?.request_id,
  );

  expect(delivered).toHaveBeenCalledOnce();
});

test("a stalled interrupt asks the user to check whether shutdown finished", async () => {
  useFakeTimers();
  const { actions, busyChanges } = setup(() => new Promise(() => {}));
  const stopping = actions.interruptTask(task("task-1"));

  await vi.advanceTimersByTimeAsync(30000);
  expect(await stopping).toContain("The current turn is still stopping");
  expect(busyChanges).toEqual([true, false]);
});

test("resuming the queue waits for its refresh", async () => {
  const refresh = deferred<void>();
  const { actions, context } = setup();
  context.refresh.mockReturnValue(refresh.promise);
  const completed = vi.fn();
  const resuming = actions.resumeQueue(task("task-1"));
  void resuming.then(completed);

  await flush();
  expect(completed).not.toHaveBeenCalled();
  refresh.resolve();
  await resuming;
  expect(completed).toHaveBeenCalledWith(undefined);
});

test("a permission decision needs a pending permission request", async () => {
  const { actions, context } = setup();

  expect(await actions.decidePermission(question, true)).toBe(
    "The permission request is no longer available.",
  );

  expect(context.tool).not.toHaveBeenCalled();
});

test("accepted answers and decisions confirm while the next view is loading", async () => {
  const { actions, context } = setup();
  const refresh = deferred<void>();
  context.refresh.mockReturnValue(refresh.promise);

  const permission: Task = {
    ...question,
    pending_input: {
      id: "request-2",
      tool: "Edit",
      kind: "permission",
      input: {},
    },
  };

  const confirmed = vi.fn();

  void actions.answer(question, { Pick: "A" }).then(confirmed);
  await flush();

  expect(context.tool).toHaveBeenCalledWith("respond", {
    task_id: "task-1",
    request_id: "request-1",
    type: "question",
    answers: { Pick: "A" },
  });

  expect(context.forgetQuestion).toHaveBeenCalledWith("request-1");
  expect(context.forgetQuestion).toHaveBeenCalledBefore(context.refresh);

  void actions.decidePermission(permission, true).then(confirmed);
  await flush();

  expect(context.refresh).toHaveBeenCalledTimes(2);
  expect(confirmed.mock.calls).toEqual([[undefined], [undefined]]);
  refresh.resolve();
});

test("redo only unpins tasks that undo could pin again", async () => {
  const { actions, context, entries } = setup();
  const a = { ...task("a"), title: "First", pin_position: 0 };
  const b = { ...task("b"), pin_position: 1 };
  context.patch({ tasks: [a, b] });

  context.tool
    .mockResolvedValueOnce({ task_ids: ["a", "b"], skipped: [] })
    .mockResolvedValueOnce({ task_ids: ["a"], skipped: ["b"] })
    .mockResolvedValueOnce({ task_ids: ["a"], skipped: [] });

  await actions.pins.setPinned([a, b], false);
  const [entry] = entries;
  assert.ok(entry);
  expect(await entry.undo()).toEqual({ warning: "1 skipped." });
  expect(entry.label).toBe("Unpinned “First”");
  await entry.redo();

  expect(context.tool).toHaveBeenLastCalledWith("app_set_task_pins", {
    pins: [{ task_id: "a", pinned: false }],
  });
});

const queued = (...ids: string[]): Task => ({
  ...task("task-1"),
  queue: ids.map((id) => ({
    id,
    message: `Text ${id}`,
    from: "user" as const,
    delivery: "queue" as const,
  })),
});

test("Clear's Undo and Redo cover only the messages the service changed", async () => {
  const all = queued("a", "b", "c", "d");

  const removed = [
    { message_id: "a", index: 0 },
    { message_id: "c", index: 1 },
    { message_id: "d", index: 2 },
  ];

  const { actions, context, entries } = setup();
  context.patch({ tasks: [all] });

  // Chat removed B before the clear, restored A before the undo, and removed
  // the rest before the redo.
  context.tool
    .mockResolvedValueOnce({ ...queued(), removed })
    .mockResolvedValueOnce({ ...queued("a", "c", "d"), restored: ["c", "d"] })
    .mockResolvedValueOnce({ ...queued("a"), removed: [] });

  await actions.clearQueue(all);
  const [entry] = entries;
  assert.ok(entry);
  assert.equal(entry.label, "Cleared 3 queued messages");
  await entry.undo();
  assert.equal(entry.label, "Cleared 2 queued messages");
  await expect(entry.redo()).rejects.toThrow("no longer queued");

  expect(context.tool.mock.calls).toEqual([
    [
      "remove_queued_messages",
      { task_id: all.id, message_ids: ["a", "b", "c", "d"] },
    ],
    ["restore_queued_messages", { task_id: all.id, messages: removed }],
    ["remove_queued_messages", { task_id: all.id, message_ids: ["c", "d"] }],
  ]);
});

test("Undo and Redo move a message back to where the service found it", async () => {
  const { actions, context, entries } = setup();
  const shown = queued("a", "b", "c");
  context.patch({ tasks: [shown] });

  // Chat had already moved C up, and moved it to the front before the redo.
  context.tool
    .mockResolvedValueOnce({ ...queued("c", "a", "b"), previous_index: 1 })
    .mockResolvedValueOnce({ ...queued("a", "c", "b"), previous_index: 0 })
    .mockResolvedValueOnce({ ...queued("c", "a", "b"), previous_index: 0 });

  await actions.moveQueued(shown, "c", 0);
  const [entry] = entries;
  assert.ok(entry);
  await entry.undo();
  await expect(entry.redo()).rejects.toThrow("nothing left to change");

  expect(context.tool.mock.calls.map(([, args]) => args.index)).toEqual([
    0, 1, 0,
  ]);
});

test("a move the service already had in place leaves nothing to undo", async () => {
  const { actions, context, entries } = setup();
  const shown = queued("a", "b", "c");
  context.patch({ tasks: [shown] });

  // Chat had removed C, so B was already last.
  context.tool.mockResolvedValue({ ...queued("a", "b"), previous_index: 1 });

  expect(await actions.moveQueued(shown, "b", 2)).toBeUndefined();
  expect(entries).toEqual([]);
});

test("a refused or failed change leaves nothing to undo, and a failed undo rejects with its message", async () => {
  let fail = true;

  const { actions, entries, context, busyChanges } = setup(async () => {
    if (fail) throw new Error("That message is no longer queued.");

    return { ...queued(), removed: [{ message_id: "a", index: 0 }] };
  });

  expect(await actions.removeQueued(queued("a"), "a")).toBe(
    "That message is no longer queued.",
  );

  expect(context.refresh).not.toHaveBeenCalled();
  expect(busyChanges).toEqual([true, false]);
  expect(entries).toEqual([]);

  context.patch({ busy: true });
  await actions.removeQueued(queued("a"), "a");
  expect(entries).toEqual([]);
  context.patch({ busy: false });

  fail = false;
  await actions.removeQueued(queued("a"), "a");
  fail = true;

  const [entry] = entries;
  assert.ok(entry);
  await expect(entry.undo()).rejects.toThrow("no longer queued");
});

test.for(["equal", "newer"])(
  "a late move keeps recorded steers and arrivals when the list timestamp is %s",
  async (time) => {
    const move = deferred<Task & { previous_index: number }>();
    const { actions, context } = setup(() => move.promise);
    const original = queued("a", "b", "c", "d");
    context.patch({ tasks: [original] });
    const moving = actions.moveQueued(original, "c", 0);

    const current = queued("b", "a", "new", "c");
    const saved = { ...queued("c", "a", "b", "d"), previous_index: 2 };
    saved.updated_at = "2026-01-01T00:00:00.000Z";

    current.updated_at =
      time === "equal" ? saved.updated_at : "2026-01-01T00:00:00.001Z";

    const [steer, a, added, c] = current.queue;
    assert.ok(steer && a);
    a.message = "Newer text";
    steer.recorded = true;
    steer.delivery = "steer";
    context.patch({ tasks: [current] });
    move.resolve(saved);
    await moving;

    expect(context.snapshot().tasks[0]?.queue).toEqual(
      time === "equal" ? [steer, c, added, a] : [steer, a, added, c],
    );
  },
);
