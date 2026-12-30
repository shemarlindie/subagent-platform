import assert from "node:assert/strict";

import { test } from "vitest";

import type { Task } from "../../../../shared/tasks/model.ts";
import { ArchiveStore } from "./archive-store.ts";
import { PinStore } from "./pin-store.ts";
import { storageTask, testStore } from "./store-test-harness.ts";

test("archive marks and pins are removed with a deleted task", () => {
  const store = testStore();
  const archive = new ArchiveStore(store);

  const save = (id: string, patch: Partial<Task> = {}) => {
    const task = { ...storageTask(id, "completed"), ...patch };

    store.save(task);

    return task;
  };

  const theirs = save("theirs", { owner: "bob" });

  const pins = new PinStore(store);

  pins.setPins(
    "alice",
    ["mine", "first", "middle", "last"].map((id) => ({
      task_id: save(id).id,
      pinned: true,
    })),
  );

  archive.archive(store.get("mine", "alice"));
  archive.archive(theirs);
  const listed = () => store.list("alice", { archived: "only" });

  assert.deepEqual(
    listed().map(({ task, pinPosition }) => [task.id, pinPosition]),
    [["mine", 0]],
  );

  store.database.client
    .prepare("UPDATE tasks SET archived_at = ? WHERE id = ?")
    .run("2000-01-01T00:00:00.000Z", "mine");

  archive.archive(store.get("mine", "alice"));

  assert.equal(listed()[0]?.archivedAt, "2000-01-01T00:00:00.000Z");

  store.delete("mine", "alice");
  assert.equal(listed().length, 0);

  pins.setPins("alice", [{ task_id: "last", pinned: true, before: "middle" }]);

  assert.deepEqual(
    Object.fromEntries(
      store
        .list("alice", { archived: "exclude" })
        .map(({ task, pinPosition }) => [task.id, pinPosition]),
    ),
    { first: 0, last: 1, middle: 2 },
  );
});
