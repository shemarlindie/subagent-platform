import assert from "node:assert/strict";

import { onTestFinished, test, vi } from "vitest";

import { ArchiveStore } from "./archive-store.ts";
import { PinStore } from "./pin-store.ts";
import { storageTask, testStore } from "./store-test-harness.ts";

test("archive marks and pins are removed with a deleted task", () => {
  const store = testStore();
  const archive = new ArchiveStore(store);

  const theirs = { ...storageTask("theirs", "completed"), owner: "bob" };
  store.save(theirs);
  const pins = new PinStore(store);
  const ids = ["mine", "first", "middle", "last"];
  for (const id of ids) store.save(storageTask(id, "completed"));

  pins.setPins(
    "alice",
    ids.map((task_id) => ({ task_id, pinned: true })),
  );

  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime(new Date("2000-01-01T00:00:00.000Z"));
  archive.archive(store.get("mine", "alice"));
  archive.archive(theirs);
  const listed = () => store.list("alice", { archived: "only" });

  assert.deepEqual(
    listed().map(({ task, pinPosition }) => [task.id, pinPosition]),
    [["mine", 0]],
  );

  vi.setSystemTime(Date.now() + 1);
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
