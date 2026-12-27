import type { ConversationMessage } from "../../../../../core/shared/tasks/conversation/messages.ts";
import {
  useController,
  useSnapshot,
} from "../../../../app/state/controller-context.tsx";
import { Button } from "../../../../shared/components/button/button.tsx";

type AskReplyButtonProps = {
  taskId: string;
  message: ConversationMessage;
  inline?: boolean;
};

/** Prepares a message about this reply for the user to review and send. */
export function AskReplyButton({
  taskId,
  message,
  inline,
}: AskReplyButtonProps) {
  const controller = useController();
  const threadMode = useSnapshot((state) => Boolean(state.conversation));

  if (!threadMode) return null;

  return (
    <>
      <Button
        variant="text"
        underline
        className="chat-handoff"
        onClick={() => controller.prepareHandoff(taskId, message)}
      >
        Ask Codex about this reply
      </Button>
      {inline && <span aria-hidden="true">·</span>}
    </>
  );
}
