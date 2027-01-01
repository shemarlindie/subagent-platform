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

/**
 * The pinned task IDs by position. Pins that `tasks` leaves out, such as other
 * chats', are holes, so the rest keep their places.
 */
export function pinOrder(tasks: Task[]) {
  const order: string[] = [];

  for (const { id, pin_position } of tasks) {
    if (pin_position !== undefined) order[pin_position] = id;
  }

  return order;
}

/** Applies the changes to the service's order, preserving each task's other fields. */
export function withPinChanges(
  tasks: Task[],
  order: string[],
  pins: TaskPin[],
) {
  const positions = new Map<string, number>();
  reorderPins(order, pins).forEach((id, index) => positions.set(id, index));

  return tasks.map((task) => {
    const position = positions.get(task.id);
    if (position === task.pin_position) return task;
    const { pin_position: _pinned, ...rest } = task;

    return position === undefined ? rest : { ...rest, pin_position: position };
  });
}

/**
 * Pin changes that put the pinned tasks among `tasks` back where they are now.
 * Going from the top down leaves each one's place right for the next.
 */
export const restorePins = (tasks: Task[]): TaskPin[] =>
  pinnedTasks(tasks).map(({ id, pin_position = 0 }) => ({
    task_id: id,
    pinned: true,
    index: pin_position,
  }));
