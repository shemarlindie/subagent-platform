import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useState } from "react";

import type {
  ApprovalTurn,
  ApprovalView,
} from "../../../core/shared/projects/project-approval.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { FormSwitch } from "../../shared/forms/form-switch.tsx";
import { errorMessage } from "../../shared/utils/error-message.ts";
import {
  approvalsTitle,
  revokeHelp,
  revokeSetting,
  serverHelp,
  serverSetting,
  serverStatus,
  stopHelp,
} from "./approval-settings.ts";
import { projectDisplayName } from "./selectors.ts";

interface CheckoutProps {
  approval: ApprovalView;
  busy: boolean;
  save: (servers: boolean | null) => void;
}

/** The draft is local to one saved version and never changes global settings. */
function Checkout({ approval, busy, save }: CheckoutProps) {
  const [draft, setDraft] = useState(approval.servers);
  const [confirm, setConfirm] = useState(false);
  const checked = approval.paused ? approval.servers : draft;
  const disabled = busy || approval.servers === checked;

  return (
    <div className="checkout-approval">
      <code>{approval.repository}</code>
      {confirm ? (
        <>
          <strong>{revokeSetting}?</strong>
          <p>{revokeHelp}</p>
          <div className="review-actions">
            <Button disabled={busy} onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button disabled={busy} variant="danger" onClick={() => save(null)}>
              Revoke
            </Button>
          </div>
        </>
      ) : (
        <>
          <FormSwitch
            label={serverSetting}
            checked={checked}
            disabled={busy || !!approval.paused}
            onCheckedChange={setDraft}
            describedBy="approval-help"
          />
          <p id="approval-help">{serverHelp(approval, checked)}</p>
          <div className="review-actions">
            <Button
              disabled={disabled}
              onClick={() => setDraft(approval.servers)}
            >
              Discard
            </Button>
            <Button
              disabled={disabled}
              variant="primary"
              onClick={() => save(checked)}
            >
              Save
            </Button>
          </div>
          <Button
            disabled={busy}
            variant="text"
            underline
            onClick={() => setConfirm(true)}
          >
            {revokeSetting}
          </Button>
        </>
      )}
    </div>
  );
}

interface TurnProps {
  turns: ApprovalTurn[];
  busy: boolean;
  stop: (turn: ApprovalTurn) => void;
}

function RunningTurns({ turns, busy, stop }: TurnProps) {
  if (!turns.length) return null;

  return (
    <div className="checkout-approval">
      <strong>Work in progress</strong>
      <p>{stopHelp}</p>
      {turns.map((turn) => (
        <div className="review-heading" key={turn.task_id}>
          <span>{turn.title}</span>
          <Button disabled={busy} onClick={() => stop(turn)}>
            Stop now
          </Button>
        </div>
      ))}
    </div>
  );
}

interface Read {
  revision?: string;
  approvals?: ApprovalView[];
  error?: string;
}

type ApprovalSettingsProps = { repository?: string; onClose: () => void };

/** Each opening reads the current checkouts. Ignore a response superseded by a settings change. */
export function ApprovalSettingsDialog({
  repository,
  onClose,
}: ApprovalSettingsProps) {
  const controller = useController();
  const revision = useSnapshot((state) => state.folderTrustRevision);
  const [read, setRead] = useState<Read>();
  const [attempt, retry] = useState(0);
  const [path, select] = useState(repository);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [turns, setTurns] = useState<ApprovalTurn[]>([]);

  useEffect(() => {
    let current = true;

    controller.projects.approvals().then(
      (approvals) => {
        if (current) {
          setRead({
            revision,
            approvals: approvals.filter((item) => item.provider === "claude"),
          });
        }
      },
      (failure) => {
        if (current) setRead({ revision, error: errorMessage(failure) });
      },
    );

    return () => {
      current = false;
    };
  }, [controller, revision, attempt]);

  const loaded = read?.revision === revision ? read : undefined;
  const list = loaded?.approvals;
  const selected = list?.find((item) => item.repository === path);

  function reload() {
    setRead(undefined);
    retry(attempt + 1);
  }

  function back() {
    select(undefined);
    setError(undefined);
  }

  async function save(value: boolean | null) {
    if (!selected || busy) return;
    setBusy(true);

    try {
      setTurns(await controller.projects.saveApproval(selected, value));
      back();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
      reload();
    }
  }

  async function stop(turn: ApprovalTurn) {
    setBusy(true);
    setError(undefined);

    try {
      await controller.projects.stopTurn(turn);
      setTurns(turns.filter((row) => row !== turn));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  const openChanged = (open: boolean) => {
    if (!open && !busy) onClose();
  };

  return (
    <Dialog.Root open onOpenChange={openChanged}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-overlay" />
        <Dialog.Popup className="dialog approval-settings">
          <div className="review-heading">
            <Dialog.Title>{approvalsTitle}</Dialog.Title>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={selected ? back : onClose}
            >
              {selected ? "Back" : "Close"}
            </Button>
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {!loaded && <p role="status">Loading approvals…</p>}
          {loaded?.error && (
            <div>
              <p className="form-error" role="alert">
                {loaded.error}
              </p>
              <Button onClick={reload}>Retry</Button>
            </div>
          )}
          {selected ? (
            <Checkout
              key={selected.version}
              approval={selected}
              busy={busy}
              save={(value) => void save(value)}
            />
          ) : (
            <>
              <RunningTurns
                turns={turns}
                busy={busy}
                stop={(turn) => void stop(turn)}
              />
              {list && !list.length && <p>No approved checkouts.</p>}
              {list && list.length > 0 && path && (
                <p>
                  No saved approval for <code>{path}</code>.
                </p>
              )}
              {list?.map((item) => (
                <Button
                  variant="ghost"
                  key={item.repository}
                  className="approval-row"
                  disabled={busy}
                  onClick={() => select(item.repository)}
                >
                  <strong>{projectDisplayName(item)}</strong>
                  <code>{item.repository}</code>
                  <span>{serverStatus(item)}</span>
                </Button>
              ))}
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
