import { useRef, useState } from "react";

import { useSnapshot } from "../../app/state/controller-context.tsx";
import type { Task } from "../../app/state/types.ts";
import { Button } from "../../shared/components/button/button.tsx";
import { ApprovalSettingsDialog } from "./approval-settings-dialog.tsx";
import { approvalsTitle, settingsSource } from "./approval-settings.ts";
import { FolderTrustDialog } from "./folder-trust-dialog.tsx";
import { registeredRepository } from "./selectors.ts";

/** Settings opens the list. Details opens this checkout directly. */
export function ApprovalLink({ repository }: { repository?: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button variant="text" underline onClick={() => setOpen(true)}>
        {approvalsTitle}
      </Button>
      {open && (
        <ApprovalSettingsDialog
          repository={repository}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

export function TaskSettingsSource({ task }: { task: Task }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  const registered = useSnapshot((state) =>
    registeredRepository(state.projects, task.repository),
  );

  const source = settingsSource(task);

  return (
    <div className="task-settings-source">
      {source && (
        <>
          <span>{source.value}</span>
          <span>{source.note}</span>
        </>
      )}
      {task.provider === "claude" && (
        <ApprovalLink repository={task.repository} />
      )}
      {task.provider === "codex" && registered && (
        <>
          <Button
            ref={trigger}
            variant="text"
            underline
            onClick={() => setOpen(true)}
          >
            Codex folder trust
          </Button>
          {open && (
            <FolderTrustDialog
              key={task.repository}
              repository={task.repository}
              onClose={() => setOpen(false)}
              restoreFocus={() => trigger.current}
            />
          )}
        </>
      )}
    </div>
  );
}
