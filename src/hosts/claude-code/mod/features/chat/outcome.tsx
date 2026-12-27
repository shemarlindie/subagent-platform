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
import { closePreview, inspect } from "../inspector/preview.ts";
import { messageTime } from "./chat-timeline.ts";
import { TurnFiles } from "./turn-files.tsx";

/** Summarize a turn even if it ended without a reply. */
function turnFacts(turn: TurnOutcome) {
  const facts = [
    { completed: "", failed: "Failed", interrupted: "Interrupted" }[
      turn.outcome
    ],
    messageTime(turn.timestamp),
    turn.runtime_ms !== null && formatDuration(turn.runtime_ms),
    typeof turn.cost_usd === "number" && `~${formatCost(turn.cost_usd)}`,
  ];

  return facts.filter(Boolean).join(" · ");
}

type MessageFooterProps = { task: Task; replyLength?: number } & (
  | { message: ConversationMessage; outcome?: undefined }
  | { message?: ConversationMessage; outcome: TurnOutcome }
);

/** Sent messages align right. Only worker messages have a More menu. */
export function MessageFooter({
  task,
  message,
  outcome,
  replyLength,
}: MessageFooterProps) {
  const worker = message?.from === "worker";
  const kind = worker ? "response" : "sent";
  const detail = outcome ? turnFacts(outcome) : messageTime(message.timestamp);
  const result = message?.changes ? message : outcome;

  return (
    <Box flexDirection="column" gap="xs">
      {result?.changes && (
        <TurnFiles
          task={task}
          turn={result.turn}
          changes={result.changes}
          replyLength={replyLength}
        />
      )}
      <Box columnGap="xs" alignItems="center" justifyContent="flex-end">
        <Box flexGrow={worker || outcome ? 1 : 0} flexShrink={1}>
          <Help>{detail}</Help>
        </Box>
        {message && (
          <CopyButton id={`copy-${kind}-${message.id}`} text={message.text} />
        )}
        {worker && (
          <IconAction
            icon="more"
            id={`turn-${message.id}`}
            quiet
            label="More"
            onPress={() => inspect({ kind: "reply", message })}
          />
        )}
      </Box>
      {outcome?.error && <Failure>{outcome.error}</Failure>}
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
        {state.conversation && message.kind === "reply" && (
          <NavRow
            id="ask-reply"
            icon="send"
            label="Ask Claude Code"
            onPress={() => controller.prepareHandoff(task.id, message)}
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
