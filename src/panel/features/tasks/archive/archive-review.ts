import { archivable } from "../../../../core/shared/tasks/archive.ts";
import { pendingWork } from "../../../../core/shared/tasks/pending-work.ts";
import type { Controller } from "../../../app/state/controller.ts";
import type { ArchiveDialog, Task } from "../../../app/state/types.ts";
import { quote } from "../../../app/state/undo-history.ts";
import { currentTasks } from "../controls/task-batches.ts";

export const archiveTitle = ({ tasks }: ArchiveDialog) =>
  tasks.length === 1
    ? "Stop and archive task?"
    : `Stop and archive ${tasks.length} tasks?`;

/** Follow the listed tasks as work finishes while the confirmation is open. */
export function archiveReview(
  controller: Controller,
  dialog: ArchiveDialog,
  listed: Task[],
) {
  const tasks = currentTasks(dialog.tasks, listed);

  const single = tasks.length === 1 ? tasks[0] : undefined;

  return {
    label: single ? "Stop and archive" : `Stop and archive ${tasks.length}`,
    empty: "Nothing needs to stop now.",
    pending: tasks.every(archivable)
      ? undefined
      : {
          lead: single
            ? `Pending work for ${quote(single.title)}`
            : "Pending work across these tasks",
          work: tasks.map(pendingWork),
          help: "Unarchiving won't restore this work.",
        },
    submit: () =>
      controller.submit(async () => {
        const { failure } = await controller.taskActions.archive.setArchived(
          tasks,
          true,
          true,
        );

        if (failure) throw failure.error;
      }),
  };
}
