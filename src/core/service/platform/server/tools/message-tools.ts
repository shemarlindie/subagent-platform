import { z } from "zod";

import {
  attachmentsSchema,
  panelAttachmentsSchema,
} from "../../../../shared/attachments/model.ts";
import { PARENT_SUPERVISION_PROTOCOL } from "../../../../shared/tasks/conversation/parent-protocol.ts";
import { WAITING_MESSAGE_LIMIT } from "../../../../shared/tasks/conversation/waiting-limit.ts";
import {
  budgetRaiseSchema,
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
  budget: budgetRaiseSchema
    .optional()
    .describe(
      "Raise the task's cost limit. Only update_budget can remove it. A running turn can keep its old limit. Report the change as update_budget describes.",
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
  const { message_id, state, task, budget } = await c.send(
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
    ...(budget && { budget }),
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
      description: `Send the worker a message. If the task is held, the message waits, and the returned pending_response or attention says what the user must decide first. New turns can recreate a removed worktree. If access changes, the worker may need a fresh session without prior context. A task holds at most ${WAITING_MESSAGE_LIMIT} waiting messages, queued or pending steers, so further steers and queued messages fail until one is taken or removed. Returns message_id and state: started, pending_steer or queued. Read replies with list_messages.`,
      schema: messageInput,
      run: (a) => sendMessage(context, authority, a),
    }),
    list_messages: tool({
      title: "Read messages",
      readOnly: true,
      description: `Read a task's conversation after a cursor: the request, messages from you and the user, worker messages, each successful turn's reply (kind reply) and a line for each visual the worker showed the user in the panel (kind visual), with the path of its file, which you can read. Pass next_cursor back as after. With wait_seconds (at most ${MAX_MESSAGE_WAIT_SECONDS}), it waits for a new message, the end of the turn or an input request. A wait that times out includes draft, the message being written. Also returns status, turn, running, pending_input, queued_messages (the queued message count) and plan progress while the worker has a plan. A plan update alone doesn't end a wait. A reply or a failed or interrupted turn without a reply (kind outcome) can include changes with the turn's net files and line counts. Incomplete files have unknown counts. unrecorded_commands means command edits may be missing. Late edits return the updated entry with the same ID. ${PARENT_SUPERVISION_PROTOCOL}`,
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
