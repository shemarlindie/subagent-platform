import type { Task } from "../tasks/types.ts";

/** What a task's changes depend on: a new status or turn reloads them. */
export const changesKey = (task: Task) => `${task.status}:${task.turn}`;

/** Whether a task's change read, full or counts, needs reading. */
export function changesStale(
  state: { task: string; key: string; loading: boolean } | undefined,
  task: Task,
) {
  return (
    !state ||
    state.task !== task.id ||
    (!state.loading && state.key !== changesKey(task))
  );
}
