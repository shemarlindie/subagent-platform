import type { RenderChildren } from "claude-code";

import type { TurnOutcome } from "../../../../../core/shared/tasks/conversation/chat.ts";
import { slashCommand } from "../../../../../core/shared/tasks/conversation/commands.ts";
import type { ConversationMessage } from "../../../../../core/shared/tasks/conversation/messages.ts";
import { citationParts } from "../../../../../panel/features/file-preview/markdown/codex-citations.ts";
import { messageAuthor } from "../../../../../panel/features/tasks/chat/message-author.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import { Card } from "../../ui/card.tsx";
import { Box, Text } from "../../ui/elements.ts";
import { Help } from "../../ui/feedback.tsx";
import { NavRow } from "../../ui/nav-row.tsx";
import { contentColumns, isTerminal } from "../../ui/view.ts";
import { MessageAttachments } from "../attachments/message-attachments.tsx";
import { WorkerMarkdown } from "../files/worker-markdown.tsx";
import { inspect } from "../inspector/preview.ts";
import { MessageFooter } from "./outcome.tsx";

type CommandTextProps = { text: string; size?: "body" | "footnote" };

/** Text with its leading slash command, if any, standing out. */
function CommandText({ text, size = "body" }: CommandTextProps) {
  const command = slashCommand(text);
  if (!command) return <Text size={size}>{text}</Text>;

  return (
    <Text size={size}>
      <Text color="suggestion">/{command}</Text>
      {text.slice(command.length + 1)}
    </Text>
  );
}

/** About 560 px in the desktop pane, matching the Codex panel. */
const MAX_BUBBLE_COLUMNS = 66;

type SentBubbleProps = Pick<ConversationMessage, "from" | "original"> & {
  children: RenderChildren;
};

/** Leave room on the left and let short messages fit their contents. */
export function SentBubble({ from, original, children }: SentBubbleProps) {
  const author = messageAuthor({ from, original });

  return (
    <Box flexDirection="column" gap="xs">
      {author && (
        <Box justifyContent="flex-end">
          <Help>{author}</Help>
        </Box>
      )}
      <Box
        alignSelf="flex-end"
        justifyContent="flex-end"
        width={Math.min(
          MAX_BUBBLE_COLUMNS,
          Math.floor(contentColumns() * 0.85),
        )}
      >
        <Card appearance={from === "parent" ? "outline" : "filled"}>
          {children}
        </Card>
      </Box>
    </Box>
  );
}

/** A message someone sent the worker, set apart from its replies. */
function SentMessage({ message }: { message: ConversationMessage }) {
  const parent = message.from === "parent";

  return (
    <SentBubble from={message.from} original={message.original}>
      {parent && !slashCommand(message.text) ? (
        <WorkerMarkdown text={message.text} />
      ) : (
        <CommandText text={message.text} size={parent ? "body" : "footnote"} />
      )}
    </SentBubble>
  );
}

type MessageProps = {
  task: Task;
  message: ConversationMessage;
  /** Still being written. */
  streaming: boolean;
  outcome?: TurnOutcome;
};

/** One message, with its attachments and how its turn ended. */
export function Message({ task, message, streaming, outcome }: MessageProps) {
  const fromWorker = message.from === "worker";
  const wrapUp = message.wrap_up;

  // A page of twelve replies must leave room for controls and attachments.
  const long = message.text.length > 5000;
  const text = long ? message.text.slice(0, 150) : message.text;

  return (
    <Box
      flexDirection="column"
      gap="xs"
      paddingX={fromWorker && isTerminal() ? "md" : 0}
      {...(fromWorker && outcome ? { key: outcome.id } : {})}
    >
      {long && (
        <NavRow
          id={`full-${message.id}`}
          label="Read full message"
          subtitle={text}
          onPress={() => inspect({ kind: "text", message })}
        />
      )}
      {!long &&
        (fromWorker ? (
          <WorkerMarkdown
            text={text}
            folder={task.workspace ?? task.repository}
          />
        ) : (
          <SentMessage message={message} />
        ))}
      {fromWorker &&
        !streaming &&
        citationParts(message.text).map((part, index) =>
          typeof part === "string" ? null : (
            <NavRow
              id={`reference-${message.id}-${index}`}
              icon="code"
              label={part.path}
              onPress={() => inspect({ kind: "reference", path: part.path })}
            />
          ),
        )}
      {wrapUp && (
        <Card>
          <Text>{wrapUp.recap}</Text>
          {wrapUp.ask && <Text weight="semibold">{wrapUp.ask}</Text>}
        </Card>
      )}
      {message.attachments?.length ? (
        <MessageAttachments
          taskId={task.id}
          attachments={message.attachments}
        />
      ) : null}
      {!streaming && (
        <MessageFooter
          task={task}
          message={message}
          outcome={outcome}
          replyLength={text.length}
        />
      )}
    </Box>
  );
}
