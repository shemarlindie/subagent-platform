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
      "Replace a queued message's text before its turn starts. It keeps its sender, attachments and place. If you edit the user's message, or they edit yours, the worker also sees the sender's text, which the message carries as original. A slash command reaches the worker on its own.",
    schema: queuedMessage.extend({
      message: z.string().min(1).max(20000),
      previous: z
        .string()
        .describe(
          "The message's exact text in get_task. The edit fails if the current text differs.",
        ),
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
        "Move a queued message to a zero-based position in the queue, after any steers the worker already has. Returns previous_index, where it was.",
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
        "Withdraw queued messages before their turns start, whoever sent them. Read the queue with get_task and pass the exact IDs the user means. To clear it, pass every ID you read. Later messages stay. A list of several skips messages that already left the queue. To undo, pass the returned removed list to restore_queued_messages.",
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
        "Put removed queued messages back at zero-based positions with their text and sender. Messages that were sent or restored since are left out of the returned restored list. Restoring never starts a turn, so a task that isn't busy keeps its queue paused. An archived task is unarchived.",
      schema: taskId.extend({
        messages: z
          .array(z.strictObject({ message_id: messageId, index: position }))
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
        "Send a queued message into the running turn instead of waiting for a turn of its own. If the turn can no longer take it, it stays at the front of the queue, so check the returned pending_steers and queue. Fails while the worker waits for input.",
      schema: queuedMessage,
      run: (a) => queueState(c.steerQueued(owner, a.task_id, a.message_id)),
    }),
    resume_queue: tool({
      description:
        "Resume a task's paused queue when the user asks. An idle task starts its next message, or retries its last turn if retry_pending is set. If get_task shows error_code execution_lost, first ask the user to check that no command from that turn is still running. Fails if the task's project was removed, its cost limit is reached or a message's delivery is uncertain, which the user resolves in the panel.",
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
