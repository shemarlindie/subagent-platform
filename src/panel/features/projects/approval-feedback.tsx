import { useLayoutEffect, useRef } from "react";

import type { ApprovalTurn } from "../../../core/shared/projects/project-approval.ts";
import { Button } from "../../shared/components/button/button.tsx";
import { Notice } from "../../shared/components/notice/notice.tsx";
import { stopHelp } from "./approval-settings.ts";

interface FeedbackProps {
  error?: string;
  readError?: string;
  reload: () => void;
  turns: ApprovalTurn[];
  busy: boolean;
  stop: (turn: ApprovalTurn) => void;
}

export function ApprovalFeedback({
  error,
  readError,
  reload,
  turns,
  busy,
  stop,
}: FeedbackProps) {
  const feedback = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (error || readError || turns.length) {
      feedback.current?.scrollIntoView({ block: "start" });
    }
  }, [error, readError, turns]);

  if (!error && !readError && !turns.length) return null;

  return (
    <div ref={feedback} className="approval-feedback">
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {readError && (
        <Notice
          tone="error"
          role="alert"
          message={readError}
          inlineAction={<Button onClick={reload}>Retry</Button>}
        />
      )}
      {turns.length > 0 && (
        <Notice tone="warning" heading="Work in progress" message={stopHelp}>
          {turns.map((turn) => (
            <div className="managed-project-summary" key={turn.task_id}>
              <span className="managed-project-info">{turn.title}</span>
              <Button disabled={busy} onClick={() => stop(turn)}>
                Stop now
              </Button>
            </div>
          ))}
        </Notice>
      )}
    </div>
  );
}
