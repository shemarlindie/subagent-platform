import { expect, test } from "vitest";

import { eventColumns } from "./event-records.ts";
import { events, taskKey } from "./schema.ts";
import { storageTask, testStore } from "./store-test-harness.ts";
import { decodeEvent } from "./stored.ts";

function storedEvent(data = '{"turn":1,"future":{"nested":[1,null]}}') {
  const store = testStore();
  store.save(storageTask("task-1", "queued"));

  const row = store.database.orm
    .insert(events)
    .values({
      task_key: taskKey("task-1"),
      type: "task.started",
      timestamp: "2026-10-09T00:00:00.000Z",
      occurred_at: "2026-10-08T23:59:59.000Z",
      data,
    })
    .returning(eventColumns)
    .get();

  return { store, row };
}

test("decodes event rows without changing metadata or arbitrary JSON fields", () => {
  const { row } = storedEvent();

  expect(decodeEvent(row, "task-1")).toEqual({
    ...row,
    task_id: "task-1",
    data: { turn: 1, future: { nested: [1, null] } },
    view: { kind: "known", type: "task.started", data: { turn: 1 } },
  });
});

test("incomplete known payloads remain opaque without losing their fields", () => {
  const { row } = storedEvent(
    JSON.stringify({ turn: "two", outcome: "completed" }),
  );

  const decoded = decodeEvent({ ...row, type: "task.turn_ended" }, "task-1");

  expect(decoded.view).toEqual({
    kind: "opaque",
    type: "task.turn_ended",
    data: { turn: "two", outcome: "completed" },
  });

  expect(decoded.data).toEqual({ turn: "two", outcome: "completed" });
});

test("corrupt events name the row and report invalid metadata before invalid JSON", () => {
  const { row } = storedEvent("invalid JSON");
  const malformed = { ...row, type: 42 } as unknown as typeof row;

  expect(() => decodeEvent(malformed, "task-1")).toThrow(
    `Stored event ${row.id} is malformed:`,
  );

  expect(() => decodeEvent(row, "task-1")).toThrow(
    `Stored event ${row.id} is not valid JSON`,
  );
});

test("stored events whose data isn't a JSON object fail with their id", () => {
  const { store, row } = storedEvent("[1]");

  expect(() => store.events("task-1", "alice")).toThrow(
    `Stored event ${row.id} is malformed`,
  );
});
