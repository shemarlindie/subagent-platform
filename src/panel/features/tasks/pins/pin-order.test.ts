import assert from "node:assert/strict";

import { test } from "vitest";

import { reorderPins } from "../../../../core/shared/tasks/pins.ts";
import { restorePins } from "./pin-order.ts";

test("restoring pins puts neighbouring and separate tasks back in place", () => {
  const order = ["a", "b", "c", "d", "e"];

  for (const ids of [
    ["b", "c"],
    ["a", "e"],
    ["b", "d", "e"],
  ]) {
    const unpinned = reorderPins(
      order,
      ids.map((task_id) => ({ task_id, pinned: false })),
    );

    assert.deepEqual(reorderPins(unpinned, restorePins(order, ids)), order);
  }

  // A moved task goes back before the task that followed it.
  const moved = reorderPins(order, [
    { task_id: "b", pinned: true, before: null },
  ]);

  assert.deepEqual(moved, ["a", "c", "d", "e", "b"]);
  assert.deepEqual(reorderPins(moved, restorePins(order, ["b"])), order);
});

test("pins without a place go to the top in the order given", () => {
  const pin = (task_id: string) => ({ task_id, pinned: true });

  assert.deepEqual(
    reorderPins(["a", "b", "c"], [pin("c"), pin("new"), pin("a")]),
    ["c", "new", "a", "b"],
  );

  // Other placements in the same request leave that order alone.
  assert.deepEqual(
    reorderPins(
      [],
      [
        { ...pin("last"), before: null },
        pin("a"),
        { ...pin("above"), before: "a" },
        pin("b"),
      ],
    ),
    ["above", "a", "b", "last"],
  );
});
