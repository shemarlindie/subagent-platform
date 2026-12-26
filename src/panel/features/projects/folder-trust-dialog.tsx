import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useRef, useState } from "react";

import {
  folderTrustHelp,
  type FolderDecision,
  type FolderTrust,
  type TrustPrompt,
} from "../../../core/shared/projects/folder-trust.ts";
import { useController } from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { errorMessage } from "../../shared/utils/error-message.ts";
import { FolderTrustStatus } from "./folder-trust-status.tsx";

interface FolderTrustDialogProps {
  repository: string;
  onClose: () => void;
  restoreFocus: () => HTMLElement | null;
}

/** Manage the same registered folder from Details or Manage projects. */
export function FolderTrustDialog({
  repository,
  onClose,
  restoreFocus,
}: FolderTrustDialogProps) {
  const controller = useController();
  const cancel = useRef<HTMLButtonElement>(null);
  const [prompt, setPrompt] = useState<Partial<TrustPrompt>>();
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);

  useEffect(() => {
    let current = true;

    controller
      .tool<FolderTrust>("app_read_folder_trust", {
        provider: "codex",
        repository,
      })
      .then(
        (result) => {
          if (current) setPrompt({ folder_trust: result });
        },
        (failure) => {
          if (current) setPrompt({ error: errorMessage(failure) });
        },
      );

    return () => {
      current = false;
    };
  }, [controller, repository, attempt]);

  const state = prompt?.folder_trust;
  const error = prompt?.error;

  function read() {
    setPrompt(undefined);
    retry(attempt + 1);
  }

  async function save(choice: FolderDecision["choice"]) {
    if (!state) return;
    setBusy(true);
    setPrompt({ folder_trust: state });

    try {
      const result = await controller.tool<TrustPrompt>(
        "app_write_folder_trust",
        { provider: "codex", repository, choice, version: state.version },
      );

      if (result.error) setPrompt(result);
      else onClose();
    } catch (failure) {
      setPrompt({ error: errorMessage(failure) });
    } finally {
      setBusy(false);
    }
  }

  function openChanged(open: boolean) {
    if (!open && !busy) onClose();
  }

  return (
    <Dialog.Root open disablePointerDismissal onOpenChange={openChanged}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-overlay folder-trust-overlay" />
        <Dialog.Popup
          id="folder-trust-dialog"
          className="dialog"
          initialFocus={cancel}
          finalFocus={restoreFocus}
        >
          <Dialog.Title>Codex folder trust</Dialog.Title>
          <code className="managed-project-path">{repository}</code>
          {state && <FolderTrustStatus state={state} />}
          <Dialog.Description>{folderTrustHelp}</Dialog.Description>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          {!state && !error && <p role="status">Reading folder trust…</p>}
          <div className="folder-trust-actions">
            {state &&
              (["trusted", "untrusted"] as const).map((choice) => (
                <Button
                  key={choice}
                  variant={choice === "trusted" ? "primary" : "default"}
                  disabled={busy}
                  onClick={() => void save(choice)}
                >
                  {choice === "trusted" ? "Trust folder" : "Mark untrusted"}
                </Button>
              ))}
            {!state && error && (
              <Button disabled={busy} onClick={read}>
                Retry
              </Button>
            )}
            <Button ref={cancel} disabled={busy} onClick={onClose}>
              Cancel
            </Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
