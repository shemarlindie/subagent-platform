/**
 * A pin change. A pinned task goes just before `before`, or last when that is
 * null or not pinned. Without `before`, it goes to the top, just below the last
 * one these changes put there. Unpinning ignores `before`.
 */
export type TaskPin = {
  task_id: string;
  pinned: boolean;
  before?: string | null;
};

/** The tasks a pin change changed, and those it skipped. */
export type PinResult = { task_ids: string[]; skipped: string[] };

/**
 * Applies pin changes in turn to `order`, the pinned task IDs from first to
 * last, and returns the new order.
 */
export function reorderPins(order: string[], pins: TaskPin[]) {
  const next = order.slice();
  let top = "";

  for (const { task_id, pinned, before } of pins) {
    const from = next.indexOf(task_id);
    if (from >= 0) next.splice(from, 1);
    if (!pinned) continue;

    if (before === undefined) {
      next.splice(next.indexOf(top) + 1, 0, task_id);
      top = task_id;
    } else {
      const to = before === null ? -1 : next.indexOf(before);
      next.splice(to < 0 ? next.length : to, 0, task_id);
    }
  }

  return next;
}
