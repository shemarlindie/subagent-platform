import assert from "node:assert/strict";

import { test } from "vitest";

import { PinStore } from "./pin-store.ts";
import { storageTask, testStore } from "./store-test-harness.ts";

test("moving a pin after a deletion keeps the leading pin first on reload", () => {
  const store = testStore();
  const pins = new PinStore(store);
  const ids = ["removed", "first", "middle", "last"];
  for (const id of ids) store.save(storageTask(id, "completed"));

  pins.setPins(
    "alice",
    ids.map((task_id) => ({ task_id, pinned: true })),
  );

  store.delete("removed", "alice");
  pins.setPins("alice", [{ task_id: "last", pinned: true, before: "middle" }]);

  const rows = store.list("alice", {});

  const position = (id: string) => {
    const pin = rows.find(({ task }) => task.id === id)?.pinPosition;
    assert.ok(pin !== undefined);

    return pin;
  };

  assert.ok(position("first") < position("last"));
  assert.ok(position("last") < position("middle"));
});
