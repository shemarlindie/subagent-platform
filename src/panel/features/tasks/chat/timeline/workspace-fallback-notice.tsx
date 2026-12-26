import { memo, useState } from "react";

import type { Task } from "../../../../app/state/types.ts";
import { Button } from "../../../../shared/components/button/button.tsx";
import { Notice } from "../../../../shared/components/notice/notice.tsx";
import {
  dismissedFallbacks,
  dismissFallback,
  workspaceFallbackReason,
} from "../../task-workspace.ts";

type WorkspaceFallbackNoticeProps = { task: Task };

/** Warns that a task lost the worktree its user's default asked for. */
export const WorkspaceFallbackNotice = memo(function WorkspaceFallbackNotice({
  task,
}: WorkspaceFallbackNoticeProps) {
  const [dismissed, setDismissed] = useState(() => dismissedFallbacks());
  const reason = workspaceFallbackReason(task);

  if (!reason || dismissed.has(task.id)) return null;

  return (
    <Notice
      tone="warning"
      message={reason}
      inlineAction={
        <Button
          variant="text"
          onClick={() => setDismissed(dismissFallback(task.id, dismissed))}
        >
          Dismiss
        </Button>
      }
    />
  );
});
