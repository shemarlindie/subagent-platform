import type { TaskMessage } from "../../../../../core/shared/tasks/model.ts";
import { Button } from "../../../../shared/components/button/button.tsx";
import { QueueMessageText } from "./queue-message-text.tsx";

type UncertainMessageRowProps = {
  message: TaskMessage;
  busy: boolean;
  resolve?: (resend: boolean) => void;
};

export function UncertainMessageRow({
  message,
  busy,
  resolve,
}: UncertainMessageRowProps) {
  return (
    <div className="chat-queue-delivery">
      <QueueMessageText message={message} />
      <span className="chat-queue-warning">
        Codex may already have received this message
      </span>
      {resolve && (
        <div className="chat-queue-controls">
          <Button
            variant="text"
            underline
            disabled={busy}
            onClick={() => resolve(true)}
          >
            Send again
          </Button>
          <Button
            variant="text"
            underline
            disabled={busy}
            onClick={() => resolve(false)}
          >
            Don’t resend
          </Button>
        </div>
      )}
    </div>
  );
}
