import { scopedProject, showsReadCompleted } from "./selectors.ts";
import type { ReadCompletedPages, Snapshot, Task, TaskList } from "./types.ts";

/**
 * The `app_list_tasks` arguments for the panel's list. It leaves archived
 * tasks out, except the open one and one a restored URL opens. Under Done,
 * All and search, it pages read completed tasks.
 */
export function taskListArgs(state: Snapshot, restored?: string) {
  const project = scopedProject(state);
  const include = new Set([state.selected, restored]);
  const { search, through, loading } = state.readCompletedPages;

  return {
    conversation_id: state.conversation ?? null,
    ...(project ? { project } : {}),
    include: [...include].filter(Boolean),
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

/** Whether a list read used a different search or set of pages. */
export function otherPages(args: ListArgs, pages: ReadCompletedPages) {
  // A poll that skipped completed tasks can't answer a search.
  if (args.read_completed === "none") return Boolean(pages.search);

  return (
    (args.search ?? "") !== pages.search ||
    JSON.stringify([args.read_completed_through, args.read_completed_page]) !==
      JSON.stringify([pages.through, pages.loading])
  );
}

/**
 * The list's pages after a list read: a paged read sets each project's
 * cursor and ends the page it loaded.
 */
export const pagesAfter = (
  pages: ReadCompletedPages,
  args: ListArgs,
  list: TaskList,
): ReadCompletedPages =>
  args.read_completed === "page"
    ? { search: pages.search, through: list.read_completed_through }
    : pages;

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
