import { Dialog } from "@base-ui/react/dialog";
import { useId, useLayoutEffect, useRef, useState } from "react";

import { useSnapshot } from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { DecisionDialog } from "../../shared/dialogs/decision-dialog.tsx";
import { ApprovalCheckout } from "./approval-checkout.tsx";
import { ApprovalFeedback } from "./approval-feedback.tsx";
import {
  approvalTitle,
  linkedApprovalHelp,
  revokeHelp,
  revokeSetting,
} from "./approval-settings.ts";
import { CheckoutPicker, type CheckoutNavigation } from "./checkout-picker.tsx";
import { projectScopeName } from "./selectors.ts";
import { useProjectApprovals } from "./use-project-approvals.ts";

interface ApprovalSettingsProps extends CheckoutNavigation {
  repository?: string;
}

type Confirmation = { kind: "revoke" | "discard"; version: string };

/** A refresh can replace the approval while its confirmation is visible. */
function activeConfirmation(
  request: Confirmation | undefined,
  { selected, changed, feedback }: ReturnType<typeof useProjectApprovals>,
) {
  if (!request || request.version !== selected?.version) return;

  if (request.kind === "discard") {
    return changed ? "Discard unsaved changes?" : undefined;
  }

  return feedback.readError ? undefined : revokeSetting + "?";
}

export function ApprovalSettingsDialog({
  repository,
  ...navigation
}: ApprovalSettingsProps) {
  const { onClose, restoreFocus } = navigation;
  const projects = useSnapshot((state) => state.projects);

  const approvals = useProjectApprovals(repository);
  const { list, selected, busy, disabled, changed, feedback } = approvals;
  const switchId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [request, setRequest] = useState<Confirmation>();

  const prompt = activeConfirmation(request, approvals);
  const revoking = request?.kind === "revoke";

  function confirm(kind: Confirmation["kind"], from: HTMLElement | null) {
    if (!selected) return;
    trigger.current = from;
    setRequest({ kind, version: selected.version });
  }

  useLayoutEffect(() => {
    if (prompt) {
      cancel.current?.focus();
    } else if (trigger.current) {
      setRequest(undefined);
      trigger.current.focus();
      trigger.current = null;
    }
  }, [prompt]);

  function close() {
    if (prompt) setRequest(undefined);
    else if (changed) confirm("discard", document.getElementById(switchId));
    else onClose();
  }

  function finishEdit(save: boolean) {
    document.getElementById(switchId)?.focus();
    if (save && selected) approvals.save(!selected.servers);
    else approvals.toggle();
  }

  function accept() {
    if (!revoking) return onClose();
    setRequest(undefined);
    approvals.save(null);
  }

  if (!repository) {
    return (
      <CheckoutPicker
        {...navigation}
        provider="claude"
        approvals={list}
        failure={
          feedback.readError ? <ApprovalFeedback {...feedback} /> : undefined
        }
      />
    );
  }

  return (
    <DecisionDialog
      kind="project-approval"
      title={prompt ?? approvalTitle}
      busy={busy}
      onClose={close}
      finalFocus={restoreFocus}
    >
      {prompt && (
        <>
          <div className="decision-body motion-swap scroll-fade" tabIndex={0}>
            <code className="managed-project-path">{repository}</code>
            <Dialog.Description>
              {revoking
                ? revokeHelp
                : "Your changes to MCP servers haven’t been saved."}
            </Dialog.Description>
          </div>
          <footer>
            <Button ref={cancel} onClick={close}>
              {revoking ? "Cancel" : "Keep editing"}
            </Button>
            <Button
              disabled={revoking && disabled}
              variant={revoking ? "danger" : "default"}
              onClick={accept}
            >
              {revoking ? "Revoke" : "Discard"}
            </Button>
          </footer>
        </>
      )}
      <div
        className="decision-body motion-swap"
        hidden={!!prompt}
        aria-busy={approvals.loading}
      >
        <ApprovalFeedback {...feedback} />
        {!list && approvals.loading && (
          <p className="form-note empty-state" role="status">
            Loading approval…
          </p>
        )}
        {list && !selected && (
          <p className="form-note empty-state">
            No saved approval for{" "}
            <code className="managed-project-path">{repository}</code>.{" "}
            {linkedApprovalHelp}
          </p>
        )}
        {selected && (
          <ApprovalCheckout
            name={projectScopeName(repository, projects)}
            approval={selected}
            switchId={switchId}
            disabled={disabled}
            changed={changed}
            toggle={approvals.toggle}
          />
        )}
      </div>
      {selected && (
        <footer className="approval-actions" hidden={!!prompt}>
          <Button
            disabled={disabled}
            variant="text"
            underline
            onClick={(event) => confirm("revoke", event.currentTarget)}
          >
            {revokeSetting}
          </Button>
          {changed && (
            <>
              <Button disabled={disabled} onClick={() => finishEdit(false)}>
                Discard
              </Button>
              <Button
                disabled={disabled}
                variant="primary"
                onClick={() => finishEdit(true)}
              >
                Save
              </Button>
            </>
          )}
        </footer>
      )}
    </DecisionDialog>
  );
}
