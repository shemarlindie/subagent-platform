import { z } from "zod";

import type { InputAuthority } from "../../../../shared/tasks/model.ts";
import { queueState } from "../../../../shared/tasks/queue-state.ts";
import type { Control } from "../../../features/tasks/runtime/control.ts";
import { taskId, tool, type ToolContext } from "./definition.ts";

const messageId = z.string().max(200);
const queuedMessage = taskId.extend({ message_id: messageId });
const position = z.number().int().nonnegative();

/** Both edit tools record who changed the text, so each passes its caller. */
const editTool = (c: Control, owner: string, by: InputAuthority) =>
  tool({
    description:
      "Replace a queued message's text before its turn starts. Write the new text yourself from the user's request. It keeps its sender, attachments and place.",
    schema: queuedMessage.extend({
      message: z.string().min(1).max(20000),
      previous: z
        .string()
        .describe("The message value from the queue in get_task."),
    }),
    run: async ({ task_id, message_id, ...edit }) =>
      queueState(await c.editQueued(owner, task_id, message_id, edit, by)),
  });

/**
 * The tools the agent and the panel share for a task's waiting messages,
 * whoever sent them.
 */
export function agentQueueTools({ c, owner, authority }: ToolContext) {
  return {
    edit_queued_message: editTool(c, owner, authority),
    move_queued_message: tool({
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
      description:
        "Send a queued message into the running turn when the user wants it sent now. To do it before the other messages, use move_queued_message.",
      schema: queuedMessage,
      run: (a) => queueState(c.steerQueued(owner, a.task_id, a.message_id)),
    }),
    resume_queue: tool({
      description:
        "Resume a paused queue or a held retry, only when the user asks for that. Asking to do a message first isn't asking to resume.",
      schema: taskId,
      run: (a) => queueState(c.resumeQueue(owner, a.task_id)),
    }),
  };
}

/** App-only tools for queue changes that carry the user's authority. */
export function queueTools(c: Control, owner: string) {
  return {
    app_edit_queued_message: tool({
      ...editTool(c, owner, "user"),
      description:
        "User interface only: change a queued message's text as the user, as edit_queued_message does.",
    }),
    app_resolve_steer_delivery: tool({
      description:
        "User interface only: decide whether to submit a message whose earlier delivery is uncertain.",
      schema: queuedMessage.extend({ resend: z.boolean() }),
      run: (a) =>
        c.resolveSteer(owner, a.task_id, a.message_id, a.resend, "user"),
    }),
  };
}
