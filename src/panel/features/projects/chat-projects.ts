import { projectKey } from "../../../core/shared/projects/project-key.ts";
import { rowStatus } from "../../../core/shared/tasks/task-status.ts";
import type { Controller } from "../../app/state/controller.ts";
import type { Project, Snapshot, Task } from "../../app/state/types.ts";
import { projectScopeName } from "./selectors.ts";

/** Every unarchived group in the chat, including projects with only unloaded history. */
export function chatProjectGroups(
  tasks: Task[],
  readCompleted?: Snapshot["readCompleted"],
  selected?: Snapshot["chatProject"],
) {
  const groups = Map.groupBy(
    tasks.filter((task) => !task.archived_at),
    projectKey,
  );

  for (const key of Object.keys(readCompleted ?? {})) {
    if (!groups.has(key)) groups.set(key, []);
  }

  // Keep the picker's selected option while its last task is being archived.
  if (selected && !groups.has(selected)) groups.set(selected, []);

  return groups;
}

/** A single chat group needs no separate heading, even when it differs from the host folder. */
export function singleChatProject(
  state: Pick<Snapshot, "tasks" | "chatProject" | "readCompleted">,
) {
  if (state.chatProject !== null) return undefined;
  const groups = chatProjectGroups(state.tasks, state.readCompleted);

  return groups.size === 1 ? groups.keys().next().value : undefined;
}

/** Drop a filter when its group disappears or the picker becomes a plain label. */
export function reconcileChatProject(
  current: Snapshot["chatProject"],
  listed: Task[],
  tasks: Task[],
  counts: Snapshot["readCompleted"],
) {
  if (!current) return current;

  const available = (rows: Task[]) => {
    const groups = chatProjectGroups(rows, counts);

    return groups.size > 1 && groups.has(current);
  };

  // Archive can hide a project's last row before the save. Undo can
  // restore that row before the service lists it again.
  return available(tasks) || (listed !== tasks && available(listed))
    ? current
    : null;
}

/** Keep the filter when a task link, arrival or undo is already in view. */
export function revealProject(
  current: Snapshot["chatProject"],
  tasks: Task[],
  id: string,
) {
  if (!current) return current;
  const task = tasks.find((item) => item.id === id);

  return task && projectKey(task) === current ? current : null;
}

/** Tasks eligible for automatic selection while the user browses a project. */
export function projectTasks(tasks: Task[], project: Snapshot["chatProject"]) {
  return project ? tasks.filter((task) => projectKey(task) === project) : tasks;
}

/** The first request and total outside the chosen project, before list filters. */
export function hiddenProjectRequests(
  tasks: Task[],
  projects: Project[],
  filter: Snapshot["chatProject"],
) {
  if (!filter) return;

  const hidden = tasks.filter(
    (task) =>
      !task.archived_at &&
      projectKey(task) !== filter &&
      rowStatus(task).kind === "input",
  );

  const [first] = hidden;
  if (!first) return;
  const name = projectScopeName(projectKey(first), projects);
  const otherProjects = new Set(hidden.map(projectKey)).size;

  return {
    id: first.id,
    count: hidden.length,
    label: requestLabel(hidden.length, otherProjects, name),
  };
}

/** Reveal a request outside the chat's project filter, even during a search. */
export function openProjectRequest(controller: Controller, id: string) {
  controller.setSearch("");
  controller.setFilter("attention");
  controller.run(() => controller.selection.select(id, "chat"));
}

/** Name the first destination and explain what the badge counts. */
function requestLabel(count: number, projects: number, name: string) {
  if (count === 1) return `Open the task that needs input in ${name}`;

  return projects === 1
    ? `${count} tasks need input in ${name}. Open the first.`
    : `${count} tasks need input across ${projects} other projects. Open the first in ${name}.`;
}
