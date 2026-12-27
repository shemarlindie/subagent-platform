import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useRef } from "react";

import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import type { ProjectAccessState } from "./types.ts";

function focusError(error: HTMLParagraphElement | null) {
  error?.focus();
}

interface ProjectAccessProps {
  review: ProjectAccessState;
  inline: boolean;
}

/** Review the exact destination in place, keeping a blocked task's draft open. */
export function ProjectAccess({ review, inline }: ProjectAccessProps) {
  const { projects } = useController();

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

  function dismiss() {
    if (!saving) projects.dismissAccess(review);
  }

  const title = "Allow tasks in this project?";

  const Description = inline ? "p" : AlertDialog.Description;

  const content = (
    <>
      <div
        className={inline ? undefined : "decision-body scroll-fade"}
        tabIndex={inline ? undefined : 0}
      >
        <code className="managed-project-path project-access-path" dir="ltr">
          {repository}
        </code>
        <Description>
          Approval applies across chats and includes linked worktrees.
        </Description>
        {!connected && <p role="status">{connection}</p>}
        {saving && <p role="status">Adding project…</p>}
        {connected && !saving && !error && (
          <p>After approval, start the task again or ask Codex to retry.</p>
        )}
        {error && (
          <p className="form-error" role="alert" tabIndex={-1} ref={focusError}>
            {error}
          </p>
        )}
      </div>
      <footer>
        <Button ref={cancel} disabled={saving} onClick={dismiss}>
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={saving || busy || !connected}
          focusableWhenDisabled
          aria-busy={saving}
          onClick={() => void projects.approveAccess(review)}
        >
          {label}
        </Button>
      </footer>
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
    <AlertDialog.Root open onOpenChange={dismiss}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="dialog-overlay project-access-overlay" />
        <AlertDialog.Popup
          className="dialog decision-dialog project-access"
          initialFocus={cancel}
          finalFocus={restoreFocus}
        >
          <AlertDialog.Title>{title}</AlertDialog.Title>
          {content}
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
