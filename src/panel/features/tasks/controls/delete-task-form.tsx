import type { SubmitEvent } from "react";
import { useWatch } from "react-hook-form";

import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import type { DeleteDialog } from "../../../app/state/types.ts";
import { defineDialog } from "../../../shared/dialogs/dialog-definition.ts";
import { DialogForm } from "../../../shared/forms/dialog-form.tsx";
import { usePersistedDialogForm } from "../../../shared/forms/use-persisted-dialog-form.ts";
import { TaskDeletionDetails } from "./task-deletion-details.tsx";
import { useTaskRemoval } from "./use-task-deletion-preview.ts";

/** Confirms deleting a task, with a choice to delete the provider's session too. */
function DeleteTaskForm({ dialog }: { dialog: DeleteDialog }) {
  const controller = useController();
  const { task } = dialog;

  const busy = useSnapshot((state) => state.busy);

  const { control, setValue } = usePersistedDialogForm("delete", {
    deleteAgentTask: false,
  });

  const includeSession = useWatch({ control, name: "deleteAgentTask" });
  const deletion = useTaskRemoval({ task_ids: [task.id] }, includeSession);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    controller.run(() =>
      controller.submit(deletion.remove, () => controller.selection.back()),
    );
  }

  return (
    <DialogForm
      variant="danger"
      submitLabel="Delete task"
      disabled={!deletion.confirmation}
      onSubmit={submit}
    >
      <p className="form-note">
        Delete this task and the resources listed below? This can't be undone.
      </p>
      <TaskDeletionDetails
        single
        review={deletion}
        disabled={busy}
        onIncludeSession={(include) => setValue("deleteAgentTask", include)}
      />
    </DialogForm>
  );
}

export const deleteTaskDialog = defineDialog<"delete">({
  title: () => "Delete task?",
  render: (dialog) => <DeleteTaskForm dialog={dialog} />,
  restoreFocus: () => document.getElementById("task-menu"),
});
