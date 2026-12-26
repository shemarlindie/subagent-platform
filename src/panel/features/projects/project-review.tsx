import { Dialog } from "@base-ui/react/dialog";
import { useRef } from "react";

import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import type { ProjectReviewState } from "./types.ts";

interface ProjectReviewProps {
  review: ProjectReviewState;
  inline: boolean;
}

/** Review the exact destination in place, keeping a blocked task's draft open. */
export function ProjectReview({ review, inline }: ProjectReviewProps) {
  const controller = useController();

  const { connected, busy, projectCandidate, connection, dialog } = useSnapshot(
    ["connected", "busy", "projectCandidate", "connection", "dialog"],
  );

  const { repository, saving, error } = review;
  const cancel = useRef<HTMLButtonElement>(null);

  const label =
    repository === projectCandidate ? "Allow tasks here" : "Add project";

  function restoreFocus() {
    return document.getElementById(
      dialog?.kind === "delegate" ? "submit" : "new-task-message",
    );
  }

  function openChanged(open: boolean) {
    if (!open && !saving) controller.projects.dismissReview(review);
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
          onClick={() => controller.projects.dismissReview(review)}
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={saving || busy || !connected}
          onClick={() => void controller.projects.approveReview(review)}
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
