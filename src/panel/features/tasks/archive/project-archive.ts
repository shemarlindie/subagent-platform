import { projectKey } from "../../../../core/shared/projects/project-key.ts";
import { archivable } from "../../../../core/shared/tasks/archive.ts";
import type { Controller } from "../../../app/state/controller.ts";
import { projectTaskArgs } from "../../../app/state/task-list-read.ts";
import type { Snapshot, Task, TaskList } from "../../../app/state/types.ts";
import { TaskChangeError } from "../controls/task-batches.ts";
import { listProject } from "../list/selectors.ts";

type ArchiveScope = { list: Snapshot } | { repository?: string };

/** Read the current list's archive or a project archive across all chats. */
export async function readArchivedTasks(
  controller: Controller,
  scope: ArchiveScope,
) {
  const filters =
    "list" in scope
      ? {
          conversation_id: scope.list.conversation ?? null,
          project: listProject(scope.list),
        }
      : { conversation_id: null, archive_root: scope.repository ?? null };

  const { tasks } = await controller.tool<TaskList>("app_list_tasks", {
    ...filters,
    archived: "only",
    read_completed: "all",
  });

  return tasks.sort((a, b) =>
    (b.archived_at ?? "").localeCompare(a.archived_at ?? ""),
  );
}

/**
 * Archives a project's completed tasks, or all its tasks, from its header menu
 * in the task list. It acts on every task of the project in the panel's scope,
 * whatever the search or filter shows, reading first the read completed tasks
 * the list left out. Archiving all asks first when a task has pending work.
 */
export function projectArchive(
  controller: Controller,
  { tasks, readCompleted }: Pick<Snapshot, "tasks" | "readCompleted">,
  project: string,
) {
  const unloaded = readCompleted?.[project] ?? 0;

  const inProject = (tasks: Task[]) =>
    tasks.filter((task) => projectKey(task) === project && !task.archived_at);

  const listed = inProject(tasks);

  const completed = (tasks: Task[]) =>
    tasks.filter((task) => task.status === "completed" && archivable(task));

  const archive = async (pick: (tasks: Task[]) => Task[]) => {
    const state = controller.getSnapshot();
    let candidates = state.tasks;

    if (state.readCompleted?.[project]) {
      const current = () =>
        controller.getSnapshot().scopeVersion === state.scopeVersion;

      try {
        const list = await controller.tool<TaskList>(
          "app_list_tasks",
          projectTaskArgs(state, project),
        );

        if (!current()) return;
        candidates = list.tasks;
      } catch (error) {
        if (!current()) return;
        throw error;
      }
    }

    const { failure } = await controller.taskActions.archive.archive(
      pick(inProject(candidates)),
    );

    if (failure) throw new TaskChangeError(failure);
  };

  return [
    {
      id: "archive-completed" as const,
      label: "Archive completed",
      disabled: !completed(listed).length && !unloaded,
      run: () => archive(completed),
    },
    {
      id: "archive-all" as const,
      label: "Archive all",
      disabled: !listed.length && !unloaded,
      run: () => archive((tasks) => tasks),
    },
  ];
}
