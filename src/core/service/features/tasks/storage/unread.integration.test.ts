import assert from "node:assert/strict";

import { eq, sql } from "drizzle-orm";
import { test } from "vitest";

import type { Task } from "../../../../shared/tasks/model.ts";
import { attention as needsAttention, tasks } from "./schema.ts";
import { storageTask, testStore } from "./store-test-harness.ts";

function fixture() {
  const store = testStore();
  const task = storageTask("read", "running");

  store.save(task);

  return { store, task };
}

test("a task is unread once it has a reply, outcome or request after what the user saw", () => {
  const { store, task } = fixture();

  // The user's own messages leave it read.
  store.event(task, "task.started", { turn: 1 });

  store.event(task, "task.instruction", {
    message: "More",
    message_id: "msg_more",
    from: "user",
    delivery: "queue",
  });

  assert.equal(store.readState(task.id).unread, false);

  const reply = store.event(task, "agent.reply", { text: "Done", turn: 1 });
  assert.equal(store.readState(task.id).unread, true);

  store.markRead(task, reply.id);
  assert.equal(store.readState(task.id).unread, false);

  for (const type of [
    "agent.message",
    "task.turn_ended",
    "task.failed",
    "agent.input_required",
  ]) {
    const event = store.eventOpaque(task, type);
    assert.equal(store.readState(task.id).unread, true, type);
    store.markRead(task, event.id);
    assert.equal(store.readState(task.id).unread, false, type);
  }
});

test("reading an earlier event never undoes a later one, nor marks events still to come", () => {
  const { store, task } = fixture();
  const first = store.event(task, "agent.reply", { text: "One", turn: 1 });
  store.markRead(task, first.id);
  const second = store.event(task, "agent.reply", { text: "Two", turn: 1 });

  assert.deepEqual(store.readState(task.id), {
    unread: true,
    through: first.id,
  });

  store.markRead(task, first.id);
  assert.equal(store.readState(task.id).unread, true);
  store.markRead(task, second.id);
  store.markRead(task, first.id);
  assert.equal(store.readState(task.id).unread, false);

  // A cursor past the newest event marks only what exists now.
  store.markRead(task, second.id + 100);
  store.event(task, "agent.reply", { text: "Three", turn: 1 });
  assert.equal(store.readState(task.id).unread, true);

  // Without a cursor, everything so far is read.
  store.markRead(task);
  assert.equal(store.readState(task.id).unread, false);
});

test("marking unread from an event leaves what came before it read, even moving the read point back", () => {
  const { store, task } = fixture();
  const first = store.event(task, "agent.reply", { text: "One", turn: 1 });
  const second = store.event(task, "agent.reply", { text: "Two", turn: 1 });
  store.markRead(task);

  store.markUnread(task, second.id);

  assert.deepEqual(store.readState(task.id), {
    unread: true,
    through: first.id,
  });

  store.markUnread(task, first.id);

  assert.deepEqual(store.readState(task.id), {
    unread: true,
    through: first.id - 1,
  });

  store.markRead(task);
  assert.equal(store.readState(task.id).unread, false);

  // With nothing to read from there on, the mark alone keeps it unread.
  store.markUnread(task, second.id + 1);

  assert.equal(store.readState(task.id).unread, true);
});

test("marking read or unread announces a change without touching the task", () => {
  const { store, task } = fixture();
  const before = store.get(task.id, "alice");
  const revision = store.revision("alice");

  store.markUnread(task);
  const unread = store.revision("alice");
  assert.notEqual(unread, revision);

  store.markRead(task);
  assert.notEqual(store.revision("alice"), unread);
  assert.deepEqual(store.get(task.id, "alice"), before);
});

test("list state gives each listed task its own read state and latest reply", () => {
  const { store, task } = fixture();

  const save = (id: string, owner: string, conversation_id: string) => {
    const saved = { ...task, id, owner, conversation_id };
    store.save(saved);

    return saved;
  };

  const replied = save("replied", "alice", "one");
  const first = store.event(replied, "agent.reply", { text: "One", turn: 1 });
  const second = store.event(replied, "agent.reply", { text: "Two", turn: 1 });
  store.markRead(replied, first.id);
  store.markUnread(save("marked", "alice", "two"));

  store.event(save("other", "bob", "one"), "agent.reply", {
    text: "Bob",
    turn: 1,
  });

  const ids = ["read", "replied", "marked"];
  const rows = store.list("alice", {}, true);

  assert.deepEqual(
    new Map(rows.map(({ task, read }) => [task.id, read])),
    new Map(
      ids.map((id) => [
        id,
        {
          ...store.readState(id),
          last_activity: id === "replied" ? second.id : 0,
        },
      ]),
    ),
  );

  assert.deepEqual(
    store.list("alice", { conversation: "one" }).map(({ task }) => task.id),
    ["replied"],
  );

  assert.deepEqual(
    new Map(
      rows
        .filter(({ reply }) => reply)
        .map(({ task, reply }) => [task.id, reply]),
    ),
    new Map([["replied", store.latestEvent("replied", "agent.reply")]]),
  );
});

test("a task needs attention until it is completed, read and not blocked on the user", () => {
  const { store, task } = fixture();

  const attention = () =>
    store.database.orm
      .select({ needed: sql`${needsAttention}`.mapWith(Number) })
      .from(tasks)
      .where(eq(tasks.id, task.id))
      .get()?.needed;

  const save = (changes: Partial<Task>) =>
    store.save(Object.assign(task, changes));

  assert.equal(attention(), 1);
  store.event(task, "agent.reply", { text: "Done", turn: 1 });
  save({ status: "completed" });
  assert.equal(attention(), 1);
  store.markRead(task);
  assert.equal(attention(), 0);

  // A blocked reply needs the user's answer even once read.
  const blocked = store.event(task, "agent.reply", {
    text: "Which?",
    turn: 1,
    wrap_up: { recap: "Asked", blocked: true },
  });

  assert.equal(attention(), 1);
  store.markRead(task);
  assert.equal(attention(), 1);

  // A new turn moves past the blocked reply.
  save({ turn: 2 });
  assert.equal(attention(), 0);

  store.markUnread(task);
  assert.equal(attention(), 1);
  store.markRead(task);
  store.markUnread(task, blocked.id);
  assert.equal(attention(), 1);
  store.markRead(task);

  store.eventOpaque(task, "task.failed");
  assert.equal(attention(), 1);
  store.markRead(task);
  assert.equal(attention(), 0);

  save({ status: "running" });
  assert.equal(attention(), 1);
});
