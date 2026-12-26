import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import type { Task } from "../../app/state/types.ts";
import { Button } from "../../shared/components/button/button.tsx";
import {
  approvalTitle,
  folderTrustTitle,
  settingsSource,
} from "./approval-settings.ts";
import { useProjectSettingsDialog } from "./project-settings-dialog.tsx";
import { registeredRepository } from "./selectors.ts";

export function TaskSettingsSource({ task }: { task: Task }) {
  const controller = useController();
  const { trigger, open, dialog } = useProjectSettingsDialog(task.repository);
  const codex = task.provider === "codex";

  const registered = useSnapshot(
    (state) => codex && registeredRepository(state.projects, task.repository),
  );

  const source = settingsSource(task);
  if (!source) return null;

  const approval = codex ? folderTrustTitle : approvalTitle;

  function reviewInChat() {
    controller.selection.setTab("chat");
    document.getElementById("tab-chat")?.focus();
  }

  return (
    <>
      <div>{source.value}</div>
      <div className="muted">{source.note}</div>
      {(task.project_review || task.provider === "claude" || registered) && (
        <Button
          ref={trigger}
          aria-haspopup={task.project_review ? undefined : "dialog"}
          variant="text"
          underline
          onClick={
            task.project_review
              ? reviewInChat
              : () => open(codex ? "codex" : "claude")
          }
        >
          {task.project_review ? "Review in Chat" : approval}
        </Button>
      )}
      {dialog}
    </>
  );
}
