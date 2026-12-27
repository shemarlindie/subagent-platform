import {
  MISSING_CHECKOUTS,
  projectKey,
} from "../../../../core/shared/projects/project-key.ts";
import { matchesSearch } from "../../../../core/shared/tasks/task-list.ts";
import {
  rowStatus,
  stopped,
  type RowKind,
} from "../../../../core/shared/tasks/task-status.ts";
import type {
  Filter,
  Question,
  Snapshot,
  Task,
} from "../../../app/state/types.ts";
import { singleChatProject } from "../../projects/chat-projects.ts";
import {
  groupTasksByProject,
  scopedProject,
} from "../../projects/selectors.ts";
import { isPinned, pinnedTasks } from "../pins/pin-order.ts";
import { statusTone } from "./task-status.ts";

/** Filter labels in display order. */
export const FILTER_LABELS: Record<Filter, string> = {
  unread: "Unread",
  attention: "Needs attention",
  failed: "Failed",
  active: "Working",
  completed: "Done",
  all: "All",
};

const EMPTY_FILTER: Record<Filter, string> = {
  all: "No tasks yet.",
  unread: "You're all caught up.",
  active: "No working tasks.",
  attention: "No tasks need attention.",
  completed: "No finished tasks.",
  failed: "No failed tasks.",
};

/** What the list says when no task matches its search and filter. */
export function emptyListText(search: string, filter: Filter) {
  if (!search) return EMPTY_FILTER[filter];
  const within = filter === "all" ? "" : ` in ${FILTER_LABELS[filter]}`;

  return `No tasks match “${search}”${within}.`;
}

export const FILTERS = Object.keys(FILTER_LABELS) as Filter[];

/** Keep All and the current filter visible even when no tasks match. */
export const showFilter = (filter: Filter, current: Filter, count: number) =>
  filter === "all" || filter === current || count > 0;

// Reading a task changes Unread's count, so the list never opens on it by itself.
const DEFAULT_FILTERS = FILTERS.filter((filter) => filter !== "unread");

export const terminal = (task: Task) =>
  ["completed", "failed"].includes(task.status) || stopped(task);

/**
 * The one status filter a task lands in besides All. The yellow dot means
 * Needs attention, a stop you asked for counts as Done, and any other failure
 * or interruption counts as Failed. The rest are working, including queued
 * turns.
 */
export function statusFilter(task: Task): Exclude<Filter, "all" | "unread"> {
  return rowFilter(rowStatus(task).kind, stopped(task));
}

export function rowFilter(
  kind: RowKind,
  wasStopped = false,
): Exclude<Filter, "all" | "unread"> {
  if (statusTone(kind) === "attention") return "attention";
  if (kind === "completed" || wasStopped) return "completed";
  if (kind === "failed" || kind === "interrupted") return "failed";

  return "active";
}

/** The snapshot fields the task list selectors read. */
export const TASK_LIST_FIELDS = [
  "tasks",
  "readCompleted",
  "readCompletedMatching",
  "readCompletedPages",
  "repository",
  "project",
  "chatProject",
  "search",
  "filter",
  "selected",
  "previousTask",
] as const;

export type TaskListState = Pick<Snapshot, (typeof TASK_LIST_FIELDS)[number]>;

// One AskUserQuestion call carries every stacked question in `questions`
// (1-4 in the Claude SDK). A request without them has no questions to show.
export const pendingQuestions = (task: Task): Question[] => {
  const questions = task.pending_input?.input.questions;

  return Array.isArray(questions) ? (questions as Question[]) : [];
};

// Unread cuts across the status filters.
export const matchesFilter = (task: Task, filter: Filter) =>
  filter === "all" ||
  (filter === "unread" ? Boolean(task.unread) : statusFilter(task) === filter);

/** The explicit list filter, independent of a chat's launch checkout. */
export const listProject = (state: TaskListState) =>
  state.chatProject ?? scopedProject(state);

// Tasks in the chosen project and search, before the status filter applies.
// Archived tasks are left out. The Projects page lists them.
export function scopedTasks(state: TaskListState) {
  const project = listProject(state);

  return state.tasks.filter(
    (task) =>
      !task.archived_at &&
      (!project || projectKey(task) === project) &&
      matchesSearch(task, state.search),
  );
}

// The chosen filter, or until one is chosen, the first in display order that holds tasks.
export function effectiveFilter(state: TaskListState): Filter {
  if (state.filter) return state.filter;
  const counts = filterCounts(state);

  return DEFAULT_FILTERS.find((filter) => counts[filter] > 0) ?? "all";
}

/** The task the list marks: the open one, or the last one closed. */
export const listedTask = (
  state: Pick<Snapshot, "selected" | "previousTask">,
) => state.selected ?? state.previousTask;

/**
 * The listed tasks in display order: pinned tasks first, whatever the status
 * filter, then the rest, grouped by project across projects. Under Unread,
 * the marked task stays listed once read, until another is chosen.
 */
export function visibleTaskList(state: TaskListState) {
  const filter = effectiveFilter(state);
  const scoped = scopedTasks(state);

  const pinned = pinnedTasks(scoped);

  const unpinned = scoped.filter(
    (task) =>
      !isPinned(task) &&
      (matchesFilter(task, filter) ||
        (filter === "unread" && task.id === listedTask(state))),
  );

  const project = listProject(state) ?? singleChatProject(state);
  const paged = listsReadCompleted(filter);
  const searching = paged && taskSearchPending(state);
  const counts = paged && !searching ? unloadedByProject(state) : undefined;
  const unloaded = totalUnloaded(counts, project);
  const groups = project ? [] : tasksByProject(unpinned, counts);

  const tasks = [
    ...pinned,
    ...(project ? unpinned : groups.flatMap((group) => group.tasks)),
  ];

  // Pins stay visible even when they don't match the status filter.
  const empty =
    !searching &&
    !unloaded &&
    !unpinned.length &&
    !pinned.some((task) => matchesFilter(task, filter));

  return {
    project,
    filter,
    pinned,
    unpinned,
    groups,
    tasks,
    unloaded,
    searching,
    empty,
  };
}

/** All listed rows in display order, including rows hidden by a collapsed group. */
export const visibleTasks = (state: TaskListState) =>
  visibleTaskList(state).tasks;

export type ProjectTasks = { project: string; tasks: Task[]; unloaded: number };

/** Keep groups in first-task order, with unresolved history last. */
function tasksByProject(
  tasks: Task[],
  counts: Snapshot["readCompleted"],
): ProjectTasks[] {
  const groups = groupTasksByProject(tasks, counts);

  const missing = groups.get(MISSING_CHECKOUTS);

  if (missing) {
    groups.delete(MISSING_CHECKOUTS);
    groups.set(MISSING_CHECKOUTS, missing);
  }

  return [...groups].map(([project, tasks]) => ({
    project,
    tasks,
    unloaded: counts?.[project] ?? 0,
  }));
}

/** Rows a project group shows before "Show more" when several projects share the list. */
export const GROUP_ROW_LIMIT = 5;

/**
 * A long group's rows up to `limit`, plus the selected task wherever it sits.
 * When only one row would hide, the group shows it.
 */
export function groupRows(
  tasks: Task[],
  selected?: string,
  limit = GROUP_ROW_LIMIT,
) {
  const shown = tasks.filter(
    (task, index) => index < limit || task.id === selected,
  );

  const hidden = tasks.filter((task) => !shown.includes(task));

  return hidden.length > 1 ? { shown, hidden } : { shown: tasks, hidden: [] };
}

/**
 * What a group's header or "Show more" row flags about tasks it hides: one dot
 * each for attention, work and unread. A task that needs input names the
 * attention dot before one paused by a rate limit.
 */
export function groupSignals(tasks: Task[]) {
  const kinds = tasks.map((task) => rowStatus(task).kind);

  return {
    attention: kinds.includes("input")
      ? "input"
      : kinds.find((kind) => statusTone(kind) === "attention"),
    working: kinds.some((kind) => statusTone(kind) === "working"),
    unread: tasks.some((task) => task.unread),
  };
}

/** Whether a filter lists completed tasks the user has read. */
export const listsReadCompleted = (filter: Filter) =>
  filter === "completed" || filter === "all";

/** Completed tasks omitted in one project or across all project groups. */
export function totalUnloaded(
  counts: Snapshot["readCompleted"],
  project?: string,
) {
  if (project) return counts?.[project] ?? 0;

  return Object.values(counts ?? {}).reduce((total, count) => total + count, 0);
}

/** Even a page with no matches returns an empty cursor map once the read finishes. */
const hasSearchPage = ({ search, readCompletedPages }: TaskListState) =>
  readCompletedPages.search === search &&
  readCompletedPages.through !== undefined;

/** Whether the search still needs to check older tasks in scope. */
export const taskSearchPending = (state: TaskListState) =>
  Boolean(
    state.search &&
    !hasSearchPage(state) &&
    totalUnloaded(state.readCompleted, listProject(state)),
  );

// Keep Done available until the search tells us how many older tasks match.
const unloadedByProject = (state: TaskListState) =>
  state.search && hasSearchPage(state)
    ? state.readCompletedMatching
    : state.readCompleted;

// Done and All count read completed tasks the list hasn't loaded.
export function filterCounts(state: TaskListState) {
  const scoped = scopedTasks(state);
  const unloaded = totalUnloaded(unloadedByProject(state), listProject(state));

  return Object.fromEntries(
    FILTERS.map((filter) => [
      filter,
      scoped.filter((task) => matchesFilter(task, filter)).length +
        (listsReadCompleted(filter) ? unloaded : 0),
    ]),
  ) as Record<Filter, number>;
}

/** A restored filter, or none when it no longer holds tasks in scope. */
export function availableFilter(state: TaskListState, filter: Filter | null) {
  if (!filter || filter === "all") return filter;

  // Search may have no matches while its chosen status remains valid in scope.
  return filterCounts({ ...state, search: "" })[filter] > 0 ? filter : null;
}

/**
 * Whether the list shows completed tasks the user has read, which load a
 * page at a time. The default filter is unknown while nothing is listed. A
 * scope with tasks always lists its newest.
 */
export function showsReadCompleted(state: TaskListState) {
  const filter =
    state.filter ?? (state.tasks.length ? effectiveFilter(state) : undefined);

  return (
    Boolean(state.readCompletedPages.search) ||
    (!!filter && listsReadCompleted(filter))
  );
}

export const selectedTask = (state: Pick<Snapshot, "tasks" | "selected">) =>
  state.tasks.find((task) => task.id === state.selected);

export const findTask = (state: Pick<Snapshot, "tasks">, id: string) =>
  state.tasks.find((task) => task.id === id);
