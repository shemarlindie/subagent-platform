import type { SubmitEvent } from "react";

import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import type { ArchiveDialog } from "../../../app/state/types.ts";
import { defineDialog } from "../../../shared/dialogs/dialog-definition.ts";
import { DialogForm } from "../../../shared/forms/dialog-form.tsx";
import { PendingWorkSummary } from "../controls/pending-work-summary.tsx";
import { archiveReview, archiveTitle } from "./archive-review.ts";

/** Confirm stopping pending work before archiving the selected tasks. */
function ArchiveForm({ dialog }: { dialog: ArchiveDialog }) {
  const controller = useController();
  const listed = useSnapshot((state) => state.tasks);

  const { label, empty, pending, submit } = archiveReview(
    controller,
    dialog,
    listed,
  );

  function confirm(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    controller.run(submit);
  }

  return (
    <DialogForm variant="danger" submitLabel={label} onSubmit={confirm}>
      {!pending ? (
        <p className="form-note">{empty}</p>
      ) : (
        <>
          <PendingWorkSummary lead={pending.lead} work={pending.work} />
          <p className="form-note">{pending.help}</p>
        </>
      )}
    </DialogForm>
  );
}

export const archiveDialog = defineDialog<"archive">({
  title: archiveTitle,
  render: (dialog) => <ArchiveForm dialog={dialog} />,
  // The archived tasks' rows and menus leave, so focus stays in the task list.
  restoreFocus: () => document.getElementById("scope"),
});
