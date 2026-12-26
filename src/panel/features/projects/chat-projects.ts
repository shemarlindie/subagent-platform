import {
  MISSING_CHECKOUTS,
  projectKey,
} from "../../../core/shared/projects/project-key.ts";
import { rowStatus } from "../../../core/shared/tasks/task-status.ts";
import type { Project, Snapshot, Task } from "../../app/state/types.ts";
import { projectScopeName } from "./selectors.ts";

/** Every unarchived group in the chat, including projects with only unloaded history. */
function chatProjectKeys(
  tasks: Task[],
  readCompleted?: Snapshot["readCompleted"],
) {
  const keys = new Set<string>();

  for (const task of tasks) {
    if (!task.archived_at) keys.add(projectKey(task));
  }

  for (const key of Object.keys(readCompleted ?? {})) keys.add(key);

  return keys;
}

/** A single chat group needs no separate heading, even when it differs from the host folder. */
export function singleChatProject(
  state: Pick<Snapshot, "tasks" | "chatProject" | "readCompleted">,
) {
  if (state.chatProject !== null) return undefined;
  const keys = chatProjectKeys(state.tasks, state.readCompleted);

  return keys.size === 1 ? keys.values().next().value : undefined;
}

/** Drop a filter when its group disappears or the picker becomes a plain label. */
export function reconcileChatProject(
  current: Snapshot["chatProject"],
  tasks: Task[],
  counts: Snapshot["readCompleted"],
) {
  if (!current) return current;
  const keys = chatProjectKeys(tasks, counts);

  return keys.size > 1 && keys.has(current) ? current : null;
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

/** Identify requests before search, paging and status filters hide their rows. */
export function chatProjectOptions(
  tasks: Task[],
  counts: Snapshot["readCompleted"],
  projects: Project[],
  filter: Snapshot["chatProject"],
) {
  const keys = chatProjectKeys(tasks, counts);

  const waiting = tasks.filter(
    (task) => !task.archived_at && rowStatus(task).kind === "input",
  );

  const needsInput = new Set(waiting.map(projectKey));

  const hidden = filter
    ? waiting.filter((task) => projectKey(task) !== filter)
    : [];

  const options = [
    { value: "", label: "All projects in this chat" },
    ...Array.from(keys, (value) => ({
      value,
      label: projectScopeName(value, projects),
      description: [
        needsInput.has(value) && "Needs input",
        value !== MISSING_CHECKOUTS && value,
      ]
        .filter(Boolean)
        .join(" · "),
    })),
  ];

  return { options, hidden };
}
