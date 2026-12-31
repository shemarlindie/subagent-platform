import { z } from "zod";

import { maxPathLength } from "../../../../shared/filesystem/path-limit.ts";
import { speedSchema } from "../../../../shared/providers/speed.ts";
import type { Control } from "../../../features/tasks/runtime/control.ts";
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

/** The tools the agent and the panel share for a task's speed and archive state. */
export function agentTaskLifecycleTools({ c, owner }: ToolContext) {
  return {
    set_task_speed: tool({
      description:
        "Set the speed a task uses from its next turn. The running turn and saved defaults stay as they are. Set it only when the user asks for a speed. Use standard or the ID of one of the model's speeds from list_workers. Faster speeds cost more. A speed the model doesn't offer fails.",
      schema: taskId.extend({ speed: speedSchema }),
      run: async (a) => {
        const task = await c.setSpeed(owner, a.task_id, a.speed);

        return { speed: task.speed, next_speed: task.next_speed };
      },
    }),
    set_tasks_archived: tool({
      description:
        "Archive or restore tasks without messaging the worker. Archived tasks leave the task lists until restored or sent a message. Get exact IDs from list_tasks, and show the user the matches first if it's unclear which tasks they mean. For finished tasks, pass only those with status completed. Archiving skips tasks with pending work. To undo, pass only the returned task_ids, the tasks changed. unchanged lists tasks already as requested. sessions groups tasks by what happened to the worker's own session, without confirming child sessions: updated, pending while it continues in the background, failed, or skipped if it couldn't be changed from here. To retry failed sessions, repeat the call with only their task IDs. From cleanup.after, the service unpins the tasks, deletes staged visuals and removes the worktrees of the cleanup.worktrees tasks, unless they are in use or have uncommitted changes. Branches stay. Restoring doesn't bring back the pin or worktree.",
      schema: z.strictObject({ task_ids: taskIds, archived: z.boolean() }),
      run: (a) => c.archives.set(owner, a.task_ids, a.archived),
    }),
  };
}

/**
 * App-only tools for how the user keeps tasks: titles, read state, stopping
 * and archiving, pins and deletion.
 */
export function taskLifecycleTools(c: Control, owner: string) {
  return {
    app_rename_task: tool({
      description: "User interface only: change a task's display title.",
      schema: taskId.extend({ title: z.string().trim().min(1).max(200) }),
      run: (a) => c.rename(owner, a.task_id, a.title),
    }),
    app_set_task_read: tool({
      description:
        "User interface only: record whether the user has read a task's replies, outcomes and requests. read true records them read through event through, the newest event the panel has shown, or through the task's newest event without it. read false marks the task unread until the user next sees it. Returns whether the task is still unread, and through, the newest event the user has read.",
      schema: taskId.extend({
        read: z.boolean(),
        through: z.number().int().nonnegative().optional(),
      }),
      run: (a) => {
        const t = c.store.get(a.task_id, owner);

        if (a.read) c.store.markRead(t, a.through);
        else c.store.markUnread(t);

        return c.store.readState(t.id);
      },
    }),
    app_mark_task_unread_from: tool({
      description:
        "User interface only: mark a task unread from event event_id on, so the replies, outcomes and requests from that event are new while earlier events stay read. Returns whether the task is still unread, and through, the newest event the user has read.",
      schema: taskId.extend({ event_id: z.number().int().positive() }),
      run: (a) => {
        const t = c.store.get(a.task_id, owner);

        c.store.markUnreadFrom(t, a.event_id);

        return c.store.readState(t.id);
      },
    }),
    app_mark_tasks_read: tool({
      description:
        "User interface only: record that the user has read every reply, outcome and request of these tasks so far.",
      schema: z.strictObject({
        task_ids: taskIds,
      }),
      run: (a) => {
        const marked = a.task_ids.map((id) => c.store.get(id, owner));

        c.store.transaction(() => {
          for (const t of marked) c.store.markRead(t);
        });

        return { task_ids: marked.map((t) => t.id) };
      },
    }),
    app_stop_and_archive_tasks: tool({
      description:
        "User interface only: stop the tasks' turns, discard their waiting messages and archive them. A new turn or changed queue during the stop can still prevent archiving. Returns the same result as set_tasks_archived.",
      schema: z.strictObject({ task_ids: taskIds }),
      run: (a) => c.archives.set(owner, a.task_ids, true, true),
    }),
    app_set_task_pins: tool({
      description:
        "User interface only: pin, move or unpin tasks in the panel's Pinned group, applying each change in turn. pinned: true pins the task or moves it just before the pinned task named by before, or last without one. pinned: false unpins it. Pinning skips archived tasks. Returns task_ids, the tasks changed, and skipped.",
      schema: z.strictObject({
        pins: z
          .array(
            z.strictObject({
              task_id: z.string(),
              pinned: z.boolean(),
              before: z.string().optional(),
            }),
          )
          .min(1)
          .max(1000),
      }),
      run: (a) => c.pins.setPins(owner, a.pins),
    }),
    app_preview_task_deletion: tool({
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
