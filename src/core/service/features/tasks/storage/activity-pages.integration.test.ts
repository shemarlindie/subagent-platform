import assert from "node:assert/strict";

import { expect, test, vi } from "vitest";

import { type Event } from "../../../../shared/events/types.ts";
import {
  EVENT_TAIL_SIZE,
  windowActivity,
  windowTurnActivity,
} from "../../../../shared/tasks/activity/activity-tail.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import * as logging from "../../../platform/logging/logger.ts";
import { ActivityPages } from "./activity-pages.ts";
import { storageTask, testStore } from "./store-test-harness.ts";
import type { Store } from "./store.ts";

function fixture(provider = "claude") {
  const store = testStore();
  const task = { ...storageTask("activity", "running"), provider };

  store.save(task);

  // Every third event is a tool call, so the tally has both kinds to count.
  let written = 0;

  /** Writes events one second apart when given a native start time. */
  const write = (count: number, from?: number) => {
    for (let i = 0; i < count; i++) {
      const n = written++;

      const occurredAt =
        from === undefined
          ? undefined
          : new Date(from + i * 1000).toISOString();

      if (n % 3 === 0) {
        store.event(task, "tool.started", { name: "Bash" }, occurredAt);
      } else {
        store.event(
          task,
          "agent.message",
          { role: "assistant", text: "Activity page message" },
          occurredAt,
        );
      }
    }
  };

  return { store, task, write };
}

/** Every event of a task, read a page at a time. */
function everything(store: Store, id: string) {
  const all: Event[] = [];

  for (let after = 0; ;) {
    const page = store.events(id, "alice", after);
    const last = page.at(-1);
    if (!last) return all;

    all.push(...page);
    after = last.id;
  }
}

test("a page is the newest window and the tally of the rest", () => {
  const { store, task, write } = fixture();
  write(EVENT_TAIL_SIZE + 250);

  const page = new ActivityPages(store).page(task, 0);
  const log = everything(store, task.id);

  assert.deepEqual(page, windowActivity(log));
  assert.equal(page.events.length, EVENT_TAIL_SIZE);
  assert.equal(page.dropped?.count, 250);
});

test("a poll returns only the events after its cursor and extends the tally", () => {
  const { store, task, write } = fixture();
  write(EVENT_TAIL_SIZE + 10);

  const pages = new ActivityPages(store);
  const first = pages.page(task, 0);
  const cursor = first.events.at(-1)?.id;
  assert.ok(cursor);

  write(1200);

  const next = pages.page(task, cursor);
  const log = everything(store, task.id);

  assert.deepEqual(next, windowActivity(log, cursor));
  assert.equal(next.events.length, EVENT_TAIL_SIZE);
});

test("a poll with nothing new does not count the history again", () => {
  const { store, task, write } = fixture();
  write(EVENT_TAIL_SIZE + 500);

  const pages = new ActivityPages(store);
  const first = pages.page(task, 0);
  const cursor = first.events.at(-1)?.id;
  assert.ok(cursor);
  const again = cachedPage(pages, task, cursor);

  assert.deepEqual(again.dropped, first.dropped);
  assert.deepEqual(again.events, []);
});

test("a turn reads from the previous turn's close through its own close", () => {
  const { store, task, write } = fixture();

  write(5);
  endTurn(store, task, 1);
  write(EVENT_TAIL_SIZE + 30);
  endTurn(store, task, 2);
  write(4);
  endTurn(store, task, 3);
  write(3);

  const pages = new ActivityPages(store);
  const log = everything(store, task.id);
  const second = pages.turn(task, 2);

  assert.deepEqual(second, windowTurnActivity(log, 2));
  assert.equal(second.events.length, EVENT_TAIL_SIZE);
  assert.equal(second.dropped?.count, 33);
  assert.equal(second.events.at(-1)?.type, "task.completed");

  assert.deepEqual(pages.turn(task, 1), windowTurnActivity(log, 1));
  assert.equal(pages.turn(task, 1).events.length, 8);
  assert.equal(pages.turn(task, 3).events.length, 7);
  assert.equal(pages.turn(task, 3).dropped, undefined);

  // A turn that has not ended runs to the newest event.
  assert.deepEqual(pages.turn(task, 4), windowTurnActivity(log, 4));
  assert.equal(pages.turn(task, 4).events.length, 3);
});

test("a service restart separates the interrupted turn from the next one", () => {
  const { store, task, write } = fixture();
  store.event(task, "task.started", { turn: 1 });
  write(1);
  store.event(task, "task.interrupted", { reason: "service_restart" });
  // A restart during startup has no task.started. Older services also omitted its number.
  store.event(task, "task.queued");
  store.event(task, "task.interrupted", { reason: "service_restart" });
  store.event(task, "task.queued");
  store.event(task, "task.interrupted", { reason: "service_restart", turn: 3 });
  store.event(task, "task.queued");

  const pages = new ActivityPages(store);
  const log = everything(store, task.id);

  for (const [turn, expected] of [
    [1, log.slice(0, 3)],
    [2, log.slice(3, 5)],
    [3, log.slice(5, 7)],
    [4, log.slice(7)],
  ] as const) {
    assert.deepEqual(pages.turn(task, turn).events, expected);
    assert.deepEqual(windowTurnActivity(log, turn).events, expected);
  }
});

/** Saves and ends a turn as the service does, with queue changes before its status. */
function endTurn(store: Store, task: Task, turn: number) {
  store.save({ ...task, turn });

  store.event(task, "task.turn_ended", {
    turn,
    outcome: "completed",
    runtime_ms: 1,
    cost_usd: 0,
  });

  store.event(task, "agent.content", { role: "user", content: [] });
  store.event(task, "task.completed", {});
}

const hour = 3_600_000;
const day = 24 * hour;

test("a Codex poll tallies a late event that happened before its window", () => {
  const { store, task, write } = fixture("codex");
  write(EVENT_TAIL_SIZE + 50, day);

  const pages = new ActivityPages(store);
  const first = pages.page(task, 0);
  assert.deepEqual(first, windowActivity(everything(store, task.id), 0, true));

  write(1, 0);

  const next = pages.page(task, first.next_cursor ?? 0);
  const log = everything(store, task.id);

  assert.deepEqual(next, windowActivity(log, first.next_cursor, true));
  assert.deepEqual(next.events, []);
  assert.equal(next.next_cursor, log.at(-1)?.id);
  assert.equal(next.dropped?.count, 51);

  assert.deepEqual(cachedPage(pages, task, next.next_cursor ?? 0), next);
});

function cachedPage(pages: ActivityPages, task: Task, cursor: number) {
  const logEvent = vi.spyOn(logging, "logEvent");
  const page = pages.page(task, cursor);

  expect(logEvent).toHaveBeenCalledExactlyOnceWith(
    "debug",
    "storage.read",
    expect.objectContaining({ tally_rows: 0, cache: "hit" }),
  );

  return page;
}

test("a Codex poll returns a late event inside its window and tallies the one it displaces", () => {
  const { store, task, write } = fixture("codex");
  write(EVENT_TAIL_SIZE + 50, day);

  const pages = new ActivityPages(store);
  const first = pages.page(task, 0);

  // Insert between the first two visible events.
  write(1, day + 50 * 1000 + 500);

  const next = pages.page(task, first.next_cursor ?? 0);
  const log = everything(store, task.id);
  const late = log.at(-1);

  assert.deepEqual(next, windowActivity(log, first.next_cursor, true));
  assert.deepEqual(next.events, [late]);
  assert.equal(next.dropped?.count, 51);
});

test("a Codex turn keeps its delivery bounds and windows by occurrence", () => {
  const { store, task, write } = fixture("codex");

  write(5, day);
  endTurn(store, task, 1);
  // Cross a storage page before merging the late child into the window.
  write(EVENT_TAIL_SIZE + 1030, 2 * day);

  store.event(
    task,
    "tool.started",
    { name: "Bash", service_turn: 2 },
    new Date(2 * day - hour).toISOString(),
  );

  endTurn(store, task, 2);
  write(3, 3 * day);

  // A child from turn two reports after turn three has started.
  const child = store.event(
    task,
    "agent.message",
    { role: "assistant", text: "late child", service_turn: 2 },
    new Date(2 * day + 1100 * 1000 + 500).toISOString(),
  );

  const pages = new ActivityPages(store);
  const log = everything(store, task.id);
  const second = pages.turn(task, 2);

  assert.deepEqual(second, windowTurnActivity(log, 2, true));
  assert.equal(second.events.length, EVENT_TAIL_SIZE);
  assert.equal(second.dropped?.count, 1035);
  // The window uses occurrence time and returns its events in delivery order.
  assert.equal(second.events.at(-2)?.type, "task.completed");
  assert.equal(second.events.at(-1)?.id, child.id);
  const third = pages.turn(task, 3);
  assert.deepEqual(third, windowTurnActivity(log, 3, true));
  assert.ok(third.events.every((event) => event.id !== child.id));
});
