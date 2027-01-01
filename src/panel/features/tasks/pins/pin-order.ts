import {
  reorderPins,
  type TaskPin,
} from "../../../../core/shared/tasks/pins.ts";
import type { Task } from "../../../app/state/types.ts";

/** Whether the user pinned the task. */
export const isPinned = (task: Task) => task.pin_position !== undefined;

/** The pinned tasks among `tasks`, in the Pinned group's order. */
export const pinnedTasks = (tasks: Task[]) =>
  tasks
    .filter(isPinned)
    .sort((a, b) => (a.pin_position ?? 0) - (b.pin_position ?? 0));

export const pinOrder = (tasks: Task[]) =>
  pinnedTasks(tasks).map((task) => task.id);

/** Applies the changes to the service's order, preserving each task's other fields. */
export function withPinChanges(
  tasks: Task[],
  order: string[],
  pins: TaskPin[],
) {
  const next = reorderPins(order, pins);
  const positions = new Map(next.map((id, index) => [id, index]));

  return tasks.map((task) => {
    const position = positions.get(task.id);
    if (position === task.pin_position) return task;
    const { pin_position: _pinned, ...rest } = task;

    return position === undefined ? rest : { ...rest, pin_position: position };
  });
}

/**
 * Pin changes that put the tasks in `ids` back where they were in `order`,
 * the pinned task IDs before a change. Each goes before the task that
 * followed it, which the changes put back first.
 */
export function restorePins(order: string[], ids: string[]): TaskPin[] {
  return order
    .flatMap((task_id, index) =>
      ids.includes(task_id)
        ? [{ task_id, pinned: true, before: order[index + 1] ?? null }]
        : [],
    )
    .reverse();
}
