import { scopedProject, showsReadCompleted } from "./selectors.ts";
import type { Snapshot, Task } from "./types.ts";

/**
 * Include the selected task even if archived. Page read completed tasks
 * under Done, All and search.
 */
export function taskListArgs(state: Snapshot) {
  const project = scopedProject(state);
  const { search, through, loading } = state.readCompletedPages;

  return {
    conversation_id: state.conversation ?? null,
    ...(project ? { project } : {}),
    include: state.selected ? [state.selected] : [],
    ...(showsReadCompleted(state)
      ? {
          read_completed: "page" as const,
          ...(through && { read_completed_through: through }),
          ...(loading && { read_completed_page: loading }),
          ...(search && { search }),
        }
      : { read_completed: "none" as const }),
  };
}

export type ListArgs = ReturnType<typeof taskListArgs>;

/** The `app_list_tasks` arguments for every unarchived task of a project in the panel's scope. */
export const projectTaskArgs = (
  state: Pick<Snapshot, "conversation">,
  project: string,
) => ({
  conversation_id: state.conversation ?? null,
  project,
  read_completed: "all" as const,
});

/**
 * Whether a list read lacks a task selected after it began, which it must
 * not drop.
 */
export const lacksNewSelection = (
  args: { include: unknown[] },
  list: { tasks: Task[] },
  selected?: string,
) =>
  Boolean(selected) &&
  !args.include.includes(selected) &&
  !list.tasks.some((task) => task.id === selected);

/** Read completed task counts a list read left out, or none when it left none out. */
export function unloadedCounts(counts: unknown) {
  if (!counts || typeof counts !== "object") return undefined;

  const entries = Object.entries(counts).filter(
    (entry): entry is [string, number] =>
      typeof entry[1] === "number" && entry[1] > 0,
  );

  return entries.length ? Object.fromEntries(entries) : undefined;
}
