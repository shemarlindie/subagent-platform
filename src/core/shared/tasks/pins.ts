/**
 * A pin change. A pinned task ends up at `index` among the owner's pins, from 0
 * at the top, or last when that is past the end.
 */
export type TaskPin = { task_id: string } & (
  { pinned: true; index: number } | { pinned: false }
);

/** The tasks a pin change changed, and those it skipped. */
export type PinResult = { task_ids: string[]; skipped: string[] };

/**
 * Applies pin changes in turn to `order`, the pinned task IDs from first to
 * last, and returns the new order.
 */
export function reorderPins(order: string[], pins: TaskPin[]) {
  const next = order.slice();

  for (const pin of pins) {
    const from = next.indexOf(pin.task_id);
    if (from >= 0) next.splice(from, 1);
    if (pin.pinned) next.splice(pin.index, 0, pin.task_id);
  }

  return next;
}
