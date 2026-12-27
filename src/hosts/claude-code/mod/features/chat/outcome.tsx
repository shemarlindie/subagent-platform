import type { TurnOutcome } from "../../../../../core/shared/tasks/conversation/chat.ts";
import type { ConversationMessage } from "../../../../../core/shared/tasks/conversation/messages.ts";
import { formatCost } from "../../../../../panel/features/tasks/chat/chat-model.ts";
import { formatDuration } from "../../../../../panel/features/tasks/list/duration.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { Page } from "../../layout/page.tsx";
import { IconAction } from "../../ui/action.tsx";
import { copyIcon, copyLabel, copyPress } from "../../ui/copied.ts";
import { CopyButton } from "../../ui/copy-button.tsx";
import { Box } from "../../ui/elements.ts";
import { Failure, Help } from "../../ui/feedback.tsx";
import { NavRow } from "../../ui/nav-row.tsx";
import { view } from "../../ui/view.ts";
import { taskLinks } from "../inspector/navigation.ts";
import { closePreview, inspect } from "../inspector/preview.ts";
import { messageTime } from "./chat-timeline.ts";

type OutcomeProps = { outcome: TurnOutcome; message?: ConversationMessage };

/** Duration and cost stay with the turn even when it ended without a reply. */
export function Outcome({ outcome, message }: OutcomeProps) {
  const facts = [
    { completed: "", failed: "Failed", interrupted: "Interrupted" }[
      outcome.outcome
    ],
    messageTime(outcome.timestamp),
    formatDuration(outcome.runtime_ms),
    typeof outcome.cost_usd === "number"
      ? `~${formatCost(outcome.cost_usd)}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Box flexDirection="column" gap="xs">
      {message ? (
        <ReplyFooter message={message} detail={facts} />
      ) : (
        <Help>{facts}</Help>
      )}
      {outcome.error && <Failure>{outcome.error}</Failure>}
    </Box>
  );
}

type ReplyFooterProps = { message: ConversationMessage; detail?: string };

/** Show reply controls beside the message time or the turn summary. */
export function ReplyFooter({ message, detail }: ReplyFooterProps) {
  return (
    <Box columnGap="xs" alignItems="center">
      <Box flexGrow={1} flexShrink={1}>
        <Help>{detail ?? messageTime(message.timestamp)}</Help>
      </Box>
      <CopyButton id={`copy-response-${message.id}`} text={message.text} />
      <IconAction
        icon="more"
        id={`turn-${message.id}`}
        quiet
        label="More"
        onPress={() => inspect({ kind: "reply", message })}
      />
    </Box>
  );
}

type ReplyActionsProps = { task: Task; message: ConversationMessage };

/** Actions that apply to one recorded reply. */
export function ReplyActions({ task, message }: ReplyActionsProps) {
  const { controller, state } = view();

  return (
    <Page
      title="Reply actions"
      subtitle={`${task.title} · Turn ${message.turn}`}
      backLabel="Conversation"
      onBack={closePreview}
    >
      <Box flexDirection="column">
        <NavRow
          immediate
          id="reply-copy"
          label={copyLabel("reply-copy", "Copy")}
          icon={copyIcon("reply-copy")}
          onPress={copyPress("reply-copy", message.text)}
        />
        {message.turn === task.turn && (
          <NavRow id="reply-changes" {...taskLinks.changes} />
        )}
        {state.conversation && message.kind === "reply" && (
          <NavRow
            id="ask-reply"
            icon="send"
            label="Ask Claude Code"
            onPress={() =>
              controller.prepareHandoff(
                task,
                { kind: "reply", id: message.id },
                message.text,
              )
            }
          />
        )}
        <NavRow
          id="reply-unread"
          icon="unread"
          immediate
          label="Mark unread from here"
          onPress={() =>
            controller.taskActions.unread.markUnreadFrom(task, message.event_id)
          }
        />
      </Box>
    </Page>
  );
}
