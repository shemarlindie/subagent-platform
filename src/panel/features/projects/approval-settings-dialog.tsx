import { Dialog } from "@base-ui/react/dialog";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";

import { useSnapshot } from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { DecisionDialog } from "../../shared/dialogs/decision-dialog.tsx";
import { ApprovalCheckout } from "./approval-checkout.tsx";
import { ApprovalFeedback } from "./approval-feedback.tsx";
import {
  approvalsTitle,
  approvalTitle,
  revokeHelp,
  revokeSetting,
  serverStatus,
} from "./approval-settings.ts";
import { CheckoutPicker, type CheckoutNavigation } from "./checkout-picker.tsx";
import { projectScopeName } from "./selectors.ts";
import { useProjectApprovals } from "./use-project-approvals.ts";

interface ApprovalSettingsProps extends CheckoutNavigation {
  repository?: string;
}

type Confirmation = "discard" | { version: string };

const discardPrompt = {
  title: "Discard unsaved changes?",
  help: "Your changes to MCP servers haven’t been saved.",
  cancel: "Keep editing",
  action: "Discard",
};

const revokePrompt = {
  title: revokeSetting + "?",
  help: revokeHelp,
  cancel: "Cancel",
  action: "Revoke",
};

/** A refresh can replace the approval while its confirmation is visible. */
function confirmation(
  request: Confirmation | undefined,
  changed: boolean,
  version?: string,
) {
  if (!request) return;
  if (request === "discard") return changed ? discardPrompt : undefined;

  return request.version === version ? revokePrompt : undefined;
}

export function ApprovalSettingsDialog({
  repository,
  choose,
  onClose,
  restoreFocus,
}: ApprovalSettingsProps) {
  const projects = useSnapshot((state) => state.projects);

  const {
    list,
    selected,
    busy,
    disabled,
    changed,
    toggle,
    save,
    feedback,
    loading,
  } = useProjectApprovals(repository);

  const switchId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [confirm, setConfirm] = useState<Confirmation>();

  const prompt = confirmation(
    confirm,
    changed,
    feedback.readError ? undefined : selected?.version,
  );

  const confirming = !!prompt;
  const revoking = prompt === revokePrompt;

  function focusSwitch() {
    document.getElementById(switchId)?.focus();
  }

  useLayoutEffect(() => {
    if (confirming) {
      cancel.current?.focus();
    } else if (trigger.current) {
      setConfirm(undefined);
      trigger.current.focus();
      trigger.current = null;
    }
  }, [confirming]);

  function close() {
    if (confirming) {
      setConfirm(undefined);
    } else if (changed) {
      trigger.current = document.getElementById(switchId);
      setConfirm("discard");
    } else {
      onClose();
    }
  }

  function requestRevoke(event: MouseEvent<HTMLButtonElement>) {
    if (!selected) return;
    trigger.current = event.currentTarget;
    setConfirm({ version: selected.version });
  }

  function discardEdit() {
    focusSwitch();
    toggle();
  }

  function saveEdit() {
    if (!selected) return;
    focusSwitch();
    void save(!selected.servers);
  }

  function accept() {
    if (!revoking) return onClose();
    setConfirm(undefined);
    void save(null);
  }

  if (!repository) {
    return (
      <CheckoutPicker
        restoreFocus={restoreFocus}
        title={approvalsTitle}
        empty="No approved checkouts."
        choose={choose}
        onClose={onClose}
        items={list?.map((item) => ({
          name: projectScopeName(item.repository, projects),
          repository: item.repository,
          status: serverStatus(item),
        }))}
        failure={
          feedback.readError ? <ApprovalFeedback {...feedback} /> : undefined
        }
      />
    );
  }

  return (
    <DecisionDialog
      kind="project-approval"
      title={prompt?.title ?? approvalTitle}
      busy={busy}
      onClose={close}
      finalFocus={restoreFocus}
    >
      {prompt && (
        <>
          <div className="decision-body motion-swap scroll-fade" tabIndex={0}>
            <code className="managed-project-path">{repository}</code>
            <Dialog.Description>{prompt.help}</Dialog.Description>
          </div>
          <footer>
            <Button ref={cancel} onClick={() => setConfirm(undefined)}>
              {prompt.cancel}
            </Button>
            <Button
              disabled={revoking && disabled}
              variant={revoking ? "danger" : "default"}
              onClick={accept}
            >
              {prompt.action}
            </Button>
          </footer>
        </>
      )}
      <div
        className="decision-body motion-swap"
        hidden={confirming}
        aria-busy={loading}
      >
        <ApprovalFeedback {...feedback} />
        {!list && loading && (
          <p className="form-note empty-state" role="status">
            Loading approval…
          </p>
        )}
        {list && !selected && (
          <p className="form-note empty-state">
            No saved approval for{" "}
            <code className="managed-project-path">{repository}</code>
          </p>
        )}
        {selected && (
          <ApprovalCheckout
            name={projectScopeName(repository, projects)}
            approval={selected}
            switchId={switchId}
            disabled={disabled}
            changed={changed}
            toggle={toggle}
          />
        )}
      </div>
      {selected && (
        <footer className="approval-actions" hidden={confirming}>
          <Button
            disabled={disabled}
            variant="text"
            underline
            onClick={requestRevoke}
          >
            {revokeSetting}
          </Button>
          {changed && (
            <>
              <Button disabled={disabled} onClick={discardEdit}>
                Discard
              </Button>
              <Button disabled={disabled} variant="primary" onClick={saveEdit}>
                Save
              </Button>
            </>
          )}
        </footer>
      )}
    </DecisionDialog>
  );
}
