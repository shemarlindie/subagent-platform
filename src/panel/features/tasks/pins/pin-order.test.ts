import { expect, test } from "vitest";

import type { TaskPin } from "../../../../core/shared/tasks/pins.ts";
import { task } from "../../../app/state/controller-test-harness.ts";
import { pinOrder, restorePins, withPinChanges } from "./pin-order.ts";

test("undoing a pin change puts each task back, whatever the list leaves out", () => {
  // Another chat's task is pinned third.
  const pinned = [0, 1, 3, 4, 5].map((pin_position) => ({
    ...task(`pin${pin_position}`),
    pin_position,
  }));

  const undone = (pins: TaskPin[]) => {
    const changed = withPinChanges(pinned, pinOrder(pinned), pins);
    expect(changed).not.toEqual(pinned);
    const ids = pins.map((pin) => pin.task_id);
    const before = pinned.filter(({ id }) => ids.includes(id));

    return withPinChanges(changed, pinOrder(changed), restorePins(before));
  };

  for (const ids of [
    ["pin3", "pin1"],
    ["pin0", "pin5"],
    ["pin1", "pin4", "pin5"],
  ]) {
    const unpin = ids.map((task_id) => ({ task_id, pinned: false }) as const);
    expect(undone(unpin)).toEqual(pinned);
  }

  for (const index of [0, 5]) {
    expect(undone([{ task_id: "pin3", pinned: true, index }])).toEqual(pinned);
  }
});
