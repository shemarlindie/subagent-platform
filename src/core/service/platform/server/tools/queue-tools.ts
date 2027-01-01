import { z } from "zod";

import { queueState } from "../../../../shared/tasks/queue-state.ts";
import { heldAttention } from "../../../features/tasks/conversation/attention.ts";
import { taskId, tool, type ToolContext } from "./definition.ts";

const messageId = z.string().max(200);
const queuedMessage = taskId.extend({ message_id: messageId });
const position = z.number().int().nonnegative();

/**
 * The tools the agent and the panel share for a task's waiting messages,
 * whoever sent them.
 */
export function agentQueueTools({ c, owner }: ToolContext) {
  return {
    edit_queued_message: tool({
      title: "Edit queued message",
      description:
        "Replace a queued message's text before its turn starts. Write the new text yourself from the user's request. It keeps its sender, attachments and place.",
      schema: queuedMessage.extend({
        message: z.string().min(1).max(20000),
      }),
      run: async (a) =>
        queueState(
          await c.editQueued(owner, a.task_id, a.message_id, a.message),
        ),
    }),
    move_queued_message: tool({
      title: "Move queued message",
      description:
        "Move a queued message to a zero-based index, such as 0 to do it first.",
      schema: queuedMessage.extend({ index: position }),
      run: (a) => {
        const { task, from } = c.moveQueued(
          owner,
          a.task_id,
          a.message_id,
          a.index,
        );

        return { ...queueState(task), previous_index: from };
      },
    }),
    remove_queued_messages: tool({
      title: "Remove queued messages",
      description:
        "Withdraw queued messages before their turns start, whoever sent them. To clear the queue, pass every ID you read. Leave any that arrived since and tell the user. To undo, pass the returned removed list to restore_queued_messages.",
      schema: taskId.extend({
        message_ids: z.array(messageId).min(1).max(1000),
      }),
      run: (a) => {
        const { task, removed } = c.removeQueued(
          owner,
          a.task_id,
          a.message_ids,
        );

        return { ...queueState(task), removed };
      },
    }),
    restore_queued_messages: tool({
      title: "Restore queued messages",
      description:
        "Put removed queued messages back at their places. An idle task's queue stays paused, and an archived task is unarchived.",
      schema: taskId.extend({
        messages: z
          // Archiving lists what it removed with each message's text as well.
          .array(z.object({ message_id: messageId, index: position }))
          .min(1)
          .max(1000),
      }),
      run: (a) => {
        const { task, restored } = c.restoreQueued(
          owner,
          a.task_id,
          a.messages,
        );

        return { ...queueState(task), restored };
      },
    }),
    steer_queued_message: tool({
      title: "Steer queued message",
      description:
        "Send a queued message into the running turn when the user wants it sent now. To do it before the other messages, use move_queued_message.",
      schema: queuedMessage,
      run: (a) => queueState(c.steerQueued(owner, a.task_id, a.message_id)),
    }),
    resume_queue: tool({
      title: "Resume queue",
      description:
        "Resume a paused queue or a held retry, only when the user asks for that. Asking to do a message first isn't asking to resume.",
      schema: taskId,
      run: (a) => queueState(c.resumeQueue(owner, a.task_id)),
    }),
    resolve_steer_delivery: tool({
      title: "Resend or drop held message",
      description:
        "Send the held_message in a task's attention again, or drop it, as the user chose. Tell them which message it was. If attention remains, follow it, since nothing runs until then.",
      schema: queuedMessage.extend({ resend: z.boolean() }),
      run: (a) => {
        const t = c.resolveSteer(owner, a.task_id, a.message_id, a.resend);

        return { ...queueState(t), ...heldAttention(c, t) };
      },
    }),
  };
}
