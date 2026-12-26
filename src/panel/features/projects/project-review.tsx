import { Dialog } from "@base-ui/react/dialog";
import { useRef, useState } from "react";

import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { errorMessage } from "../../shared/utils/error-message.ts";

interface ProjectReviewProps {
  repository: string;
  inline: boolean;
}

/** Review the exact destination in place, keeping a blocked task's draft open. */
export function ProjectReview({ repository, inline }: ProjectReviewProps) {
  const controller = useController();

  const { connected, busy, projectCandidate, connection, dialog } = useSnapshot(
    ["connected", "busy", "projectCandidate", "connection", "dialog"],
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const cancel = useRef<HTMLButtonElement>(null);

  const label =
    repository === projectCandidate ? "Allow tasks here" : "Add project";

  function restoreFocus() {
    return document.getElementById(
      dialog?.kind === "delegate" ? "submit" : "new-task-message",
    );
  }

  function openChanged(open: boolean) {
    if (!open && !saving) controller.projects.dismissReview();
  }

  async function approve() {
    setSaving(true);
    setError("");
    const before = controller.getSnapshot();

    try {
      await controller.projects.approveExact(repository);
      const after = controller.getSnapshot();

      if (
        after.scopeVersion === before.scopeVersion &&
        after.projectReview === before.projectReview
      ) {
        controller.projects.dismissReview();
      }
    } catch (failure) {
      setError(errorMessage(failure));
      setSaving(false);
    }
  }

  const title = "Allow tasks in this project?";

  const Description = inline ? "p" : Dialog.Description;

  const content = (
    <>
      <code className="managed-project-path project-review-path" dir="ltr">
        {repository}
      </code>
      <Description>
        Approval applies across chats and includes linked worktrees. After
        approval, start the task again or ask Codex to retry.
      </Description>
      {!connected && <p role="status">{connection}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="project-review-actions">
        <Button
          ref={cancel}
          disabled={saving}
          onClick={() => controller.projects.dismissReview()}
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={saving || busy || !connected}
          onClick={() => void approve()}
        >
          {saving ? "Adding…" : label}
        </Button>
      </div>
    </>
  );

  if (inline) {
    return (
      <section className="inline-preview" aria-label="Project approval">
        <strong>{title}</strong>
        {content}
      </section>
    );
  }

  return (
    <Dialog.Root open disablePointerDismissal onOpenChange={openChanged}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-overlay project-review-overlay" />
        <Dialog.Popup
          className="dialog project-review"
          initialFocus={cancel}
          finalFocus={restoreFocus}
        >
          <Dialog.Title>{title}</Dialog.Title>
          {content}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
