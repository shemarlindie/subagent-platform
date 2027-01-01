import { z } from "zod";

import { maxPathLength } from "../../../../shared/filesystem/path-limit.ts";
import { speedSchema } from "../../../../shared/providers/speed.ts";
import { deletionPrompt } from "../../../features/tasks/input/deletion-prompt.ts";
import type { Control } from "../../../features/tasks/runtime/control.ts";
import { setTasksRead } from "../../../features/tasks/storage/task-read-state.ts";
import {
  deletionConfirmation,
  missingRepositories,
  taskId,
  tool,
  type ToolContext,
} from "./definition.ts";

const taskIds = z.array(z.string()).min(1).max(1000);

const archivedOnly = z
  .boolean()
  .optional()
  .describe("Refuse if any of task_ids is no longer archived.");

export function agentTaskLifecycleTools({ c, owner }: ToolContext) {
  return {
    rename_task: tool({
      title: "Rename task",
      description:
        "Change a task's display title when the user asks. Its branch and folder keep their names.",
      schema: taskId.extend({ title: z.string().trim().min(1).max(200) }),
      run: (a) => {
        const { id, title, updated_at } = c.rename(owner, a.task_id, a.title);

        return { id, title, updated_at };
      },
    }),
    set_task_pins: tool({
      title: "Pin, move, or unpin tasks",
      description:
        "Pin, move or unpin tasks in the user's task list. Put all the changes in one call, which applies them in turn. First read each pin_position from list_tasks with mode compact, pinned true and conversation_id null, since the user and other chats change the same list. Send only the tasks the user asked to move. The others shift to make room. Archived tasks can't be pinned and come back in skipped.",
      schema: z.strictObject({
        pins: z
          .array(
            z.union([
              taskId.extend({
                pinned: z.literal(true),
                index: z
                  .number()
                  .int()
                  .nonnegative()
                  .describe(
                    "The task's final place in the pinned list, counted without its old place. 0 is the top, and 1000 puts it last. For example, to move the task at 1 down to just above the one at 4, use 3, and to just below it, use 4.",
                  ),
              }),
              taskId.extend({ pinned: z.literal(false) }),
            ]),
          )
          .min(1)
          .max(1000),
      }),
      run: (a) => c.pins.setPins(owner, a.pins),
    }),
    set_tasks_read: tool({
      title: "Mark tasks read or unread",
      description:
        "Mark tasks read or unread for the user, only when they ask. Reading a task yourself doesn't mark it read. Deleted tasks come back in skipped.",
      schema: z.strictObject({
        changes: z
          .array(
            z.union([
              taskId.extend({
                read: z.literal(true),
                event_id: z
                  .number()
                  .int()
                  .nonnegative()
                  .describe(
                    "The last event to count as read: last_activity from list_tasks with mode compact, or next_cursor from list_messages.",
                  ),
              }),
              taskId.extend({
                read: z.literal(false),
                event_id: z
                  .number()
                  .int()
                  .positive()
                  .optional()
                  .describe(
                    "The first unread message, to keep earlier ones read.",
                  ),
              }),
            ]),
          )
          .min(1)
          .max(1000),
      }),
      run: (a) => {
        const result = setTasksRead(c.store, owner, a.changes);

        const stillUnread = a.changes.some(
          ({ task_id, read }) =>
            read &&
            result.tasks.some(
              (task) => task.task_id === task_id && task.unread,
            ),
        );

        return {
          ...result,
          ...(stillUnread && {
            next_step:
              "Any task marked read that is still unread has later activity the user hasn't seen. Leave it unread and tell them.",
          }),
        };
      },
    }),
    set_task_speed: tool({
      title: "Change task speed",
      description:
        "Set the speed a task uses from its next turn, only when the user asks. Use standard or the ID of one of the model's speeds from list_workers. Faster speeds cost more.",
      schema: taskId.extend({ speed: speedSchema }),
      run: async (a) => {
        const task = await c.setSpeed(owner, a.task_id, a.speed);

        return { speed: task.speed, next_speed: task.next_speed };
      },
    }),
    set_tasks_archived: tool({
      title: "Archive or unarchive tasks",
      description:
        "Archive or restore tasks. If the user means one task and several match, ask which. Archiving skips tasks with pending work. Set stop only when the user asks to stop that work. Otherwise, say why any tasks were skipped and end by asking whether to stop and archive them. Tell the user which messages a stop removed. restore_queued_messages puts them back. sessions covers only the worker's own session. A task listed there as failed was still archived or restored, and a call with only its ID retries the session. Later cleanup can remove worktrees without uncommitted changes. Branches stay.",
      schema: z.strictObject({
        task_ids: taskIds,
        archived: z.boolean(),
        stop: z.boolean().optional(),
      }),
      run: (a) => c.archives.set(owner, a.task_ids, a.archived, a.stop),
    }),
    delete_tasks: tool({
      title: "Delete tasks",
      destructive: true,
      description:
        "Permanently delete tasks, only when the user asks to delete them. To archive or clean up, use set_tasks_archived. Name the tasks in your reply, then call this. The host asks the user to confirm. If it can't, point them to Delete task in the panel. Set delete_agent_task only if the user also asks to delete the workers' own sessions.",
      schema: z.strictObject({
        task_ids: taskIds,
        delete_agent_task: z.boolean().default(false),
      }),
      run: async (a) =>
        deletionPrompt(
          await c.taskDeletionPreview(owner, a.task_ids, a.delete_agent_task),
        ),
    }),
  };
}

export function taskDeletionTools(c: Control, owner: string) {
  return {
    app_preview_task_deletion: tool({
      title: "Preview task deletion",
      readOnly: true,
      description:
        "User interface only: preview deletion by task_ids, repository or missing folder paths. Show the user the affected tasks, worktrees, branches and optional provider sessions, including any session trees. Pass the returned confirmation to the matching removal tool.",
      // Keep an object root so the MCP SDK preserves the tool's input metadata.
      schema: z
        .strictObject({
          task_ids: taskIds.optional(),
          missing: missingRepositories.optional(),
          repository: z.string().min(1).max(maxPathLength).optional(),
          delete_agent_task: z.boolean().default(false),
          archived_only: archivedOnly,
        })
        .refine(
          (a) =>
            [a.task_ids, a.repository, a.missing].filter(Boolean).length === 1,
          "Choose task IDs, a project or missing folders.",
        ),
      run: (a) =>
        c.taskDeletionPreview(
          owner,
          a.task_ids ?? a.repository ?? { missing: a.missing ?? [] },
          a.delete_agent_task,
          a.archived_only,
        ),
    }),
    app_delete_tasks: tool({
      title: "Delete tasks from panel",
      destructive: true,
      description:
        "User interface only: delete the reviewed resources. Pass the confirmation from app_preview_task_deletion with the same task IDs, delete_agent_task and archived_only choices. It first stops the tasks' turns and discards their waiting messages. Refresh the preview if resources change. This can't be undone.",
      schema: z.strictObject({
        task_ids: taskIds,
        delete_agent_task: z.boolean().default(false),
        archived_only: archivedOnly,
        confirmation: deletionConfirmation,
      }),
      run: (a) =>
        c.delete(
          owner,
          a.task_ids,
          a.delete_agent_task,
          a.confirmation,
          a.archived_only,
        ),
    }),
  };
}
