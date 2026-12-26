import { Dialog } from "@base-ui/react/dialog";
import { useRef, useState } from "react";

import {
  folderTrustHelp,
  type FolderDecision,
  type TrustPrompt,
} from "../../../core/shared/projects/folder-trust.ts";
import { useController } from "../../app/state/controller-context.tsx";
import { Button } from "../../shared/components/button/button.tsx";
import { DecisionDialog } from "../../shared/dialogs/decision-dialog.tsx";
import { errorMessage } from "../../shared/utils/error-message.ts";
import { folderTrustTitle } from "./approval-settings.ts";
import { FolderTrustStatus } from "./folder-trust-status.tsx";
import { useProjectRead } from "./use-project-read.ts";

interface FolderTrustDialogProps {
  repository: string;
  onClose: () => void;
  restoreFocus: () => HTMLElement | null;
}

export function FolderTrustDialog({
  repository,
  onClose,
  restoreFocus,
}: FolderTrustDialogProps) {
  const controller = useController();
  const cancel = useRef<HTMLButtonElement>(null);

  const {
    value,
    error: readError,
    reload,
  } = useProjectRead(repository, () =>
    controller.projects.folderTrust(repository),
  );

  const [prompt, setPrompt] = useState<Partial<TrustPrompt>>();
  const [busy, setBusy] = useState(false);
  const state = prompt ? prompt.folder_trust : value;
  const error = prompt?.error ?? readError;

  function read() {
    setPrompt(undefined);
    reload();
  }

  async function save(choice: FolderDecision["choice"]) {
    if (!state) return;
    setBusy(true);
    setPrompt({ folder_trust: state });

    try {
      const result = await controller.projects.setFolderTrust({
        repository,
        choice,
        version: state.version,
      });

      if (result.error) setPrompt(result);
      else onClose();
    } catch (failure) {
      setPrompt({ error: errorMessage(failure) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <DecisionDialog
      kind="folder-trust"
      title={folderTrustTitle}
      busy={busy}
      onClose={onClose}
      initialFocus={cancel}
      finalFocus={restoreFocus}
    >
      <div className="decision-body scroll-fade" tabIndex={0}>
        <code className="managed-project-path">{repository}</code>
        {state && <FolderTrustStatus state={state} />}
        <Dialog.Description>{folderTrustHelp}</Dialog.Description>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {!state && !error && <p role="status">Reading folder trust…</p>}
      </div>
      <footer>
        <Button ref={cancel} disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        {state &&
          (["untrusted", "trusted"] as const).map((choice) => (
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
      </footer>
    </DecisionDialog>
  );
}
