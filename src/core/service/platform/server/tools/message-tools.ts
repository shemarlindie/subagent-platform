import { z } from "zod";

import {
  attachmentsSchema,
  panelAttachmentsSchema,
} from "../../../../shared/attachments/model.ts";
import {
  deliveries,
  type InputAuthority,
} from "../../../../shared/tasks/model.ts";
import { heldAttention } from "../../../features/tasks/conversation/attention.ts";
import {
  MAX_MESSAGE_WAIT_SECONDS,
  pollMessages,
  readMessages,
} from "../../../features/tasks/conversation/message-poll.ts";
import { pendingResponse } from "../../../features/tasks/input/pending-response.ts";
import type { SendOptions } from "../../../features/tasks/runtime/send-requests.ts";
import { taskCursor, taskId, tool, type ToolContext } from "./definition.ts";

const messageInput = taskId.extend({
  request_id: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe(
      "Reuse the same ID and payload when retrying an uncertain send. Accepted sends are deduplicated across service restarts.",
    ),
  message: z.string().min(1).max(20000),
  delivery: z
    .enum(deliveries)
    .default("steer")
    .describe(
      "steer (default): the running turn takes it at its next tool boundary without stopping. queue: it waits for a turn of its own. interrupt: stops the running turn and starts the next one with this message and any pending steers. On an idle task, each starts the next turn. A task waiting for input cannot be steered. Answer it with respond or queue the message.",
    ),
  attachments: attachmentsSchema,
});

/** Both send tools report the same receipt. Each passes its authenticated sender. */
async function sendMessage(
  { c, owner }: ToolContext,
  sender: InputAuthority,
  {
    task_id,
    message,
    ...options
  }: SendOptions & { task_id: string; message: string },
) {
  const { message_id, state, task } = await c.send(
    owner,
    task_id,
    message,
    sender,
    options,
  );

  return {
    message_id,
    state,
    status: task.status,
    ...(task.project_review && { waiting_reason: task.waiting_reason }),
    ...pendingResponse(c, task),
    ...heldAttention(c, task),
  };
}

/** The agent's tools for a task's conversation. */
export function agentMessageTools(context: ToolContext) {
  const { c, owner, authority } = context;

  return {
    send_message: tool({
      title: "Send message",
      description:
        "Send the worker a message. If the task is held, the message waits, and pending_response or attention says what the user must decide first. Read replies with list_messages.",
      schema: messageInput,
      run: (a) => sendMessage(context, authority, a),
    }),
    list_messages: tool({
      title: "Read messages",
      readOnly: true,
      description:
        "Read a task's conversation. Pass next_cursor back as after. wait_seconds waits for a message, the end of the turn, or a request for input. draft is the message being written. kind outcome is a failed or stopped turn without a reply. unrecorded_commands means command edits may be missing. Read the final reply before reporting success. If a reply asks something in wrap_up and you sent the turn's message, answer with send_message unless the decision is the user's.",
      schema: taskCursor.extend({
        wait_seconds: z
          .number()
          .min(0)
          .max(MAX_MESSAGE_WAIT_SECONDS)
          .default(0),
      }),
      run: async (a, { signal }) => {
        const result = await pollMessages(
          c,
          owner,
          a.task_id,
          a.after,
          a.wait_seconds,
          signal,
        );

        // The parent has now picked up the updates this read covered.
        c.pendingUpdates.clearRange(
          owner,
          a.task_id,
          a.after,
          result.next_cursor,
        );

        return result;
      },
    }),
    get_message: tool({
      title: "Read one message",
      readOnly: true,
      description:
        "Read one message or turn outcome by task and message ID, including its file summary if available, independent of the polling cursor.",
      schema: taskId.extend({ message_id: z.string().min(1) }),
      run: (a) => {
        const [message] = readMessages(
          c.store,
          c.visuals,
          owner,
          a.task_id,
          0,
          a.message_id,
        ).messages;

        if (!message) throw new Error("Message not found");

        if (message.kind === "reply") {
          c.pendingUpdates.clear(owner, [message.event_id]);
        }

        return { message };
      },
    }),
  };
}

/** App-only tools for the panel's composer. */
export function messageTools(context: ToolContext) {
  const { c, owner } = context;

  return {
    app_send_message: tool({
      title: "Send message from panel",
      description:
        "User interface only: send the user's message to a task, as send_message does.",
      schema: messageInput.extend({ attachments: panelAttachmentsSchema }),
      run: (a) => sendMessage(context, "user", a),
    }),
    app_list_commands: tool({
      title: "List slash commands",
      readOnly: true,
      description:
        "User interface only: the slash commands the task's session offers, for composer suggestions. Commands a task refuses are left out.",
      schema: taskId,
      run: async (a) => ({ commands: await c.commands(owner, a.task_id) }),
    }),
  };
}
