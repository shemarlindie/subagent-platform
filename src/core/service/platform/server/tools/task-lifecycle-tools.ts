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

/** The tools the agent and the panel share for how the user keeps tasks. */
export function agentTaskLifecycleTools({ c, owner }: ToolContext) {
  return {
    rename_task: tool({
      description:
        "Change a task's display title when the user asks. Its branch and folder keep their names.",
      schema: taskId.extend({ title: z.string().trim().min(1).max(200) }),
      run: (a) => {
        const { id, title, updated_at } = c.rename(owner, a.task_id, a.title);

        return { id, title, updated_at };
      },
    }),
    set_task_pins: tool({
      description:
        "Pin, move or unpin tasks in the user's task list, applying each change in turn. Archived tasks can't be pinned and come back in skipped.",
      schema: z.strictObject({
        pins: z
          .array(
            z.strictObject({
              task_id: z.string(),
              pinned: z.boolean(),
              before: z
                .string()
                .nullable()
                .optional()
                .describe(
                  "Omit it to put the listed tasks at the top in the order given. Otherwise, the pinned task to go just above, or null to go last.",
                ),
            }),
          )
          .min(1)
          .max(1000),
      }),
      run: (a) => c.pins.setPins(owner, a.pins),
    }),
    set_task_speed: tool({
      description:
        "Set the speed a task uses from its next turn, only when the user asks. Use standard or the ID of one of the model's speeds from list_workers. Faster speeds cost more.",
      schema: taskId.extend({ speed: speedSchema }),
      run: async (a) => {
        const task = await c.setSpeed(owner, a.task_id, a.speed);

        return { speed: task.speed, next_speed: task.next_speed };
      },
    }),
    set_tasks_archived: tool({
      description:
        "Archive or restore tasks. If the user means one task and several match, ask which. Archiving skips tasks with pending work. Set stop only when the user asks to stop that work. Otherwise, say why any tasks were skipped and end by asking whether to stop and archive them. Tell the user which messages a stop removed. restore_queued_messages puts them back. sessions covers only the worker's own session. A task listed there as failed was still archived or restored, and a call with only its ID retries the session. Later cleanup can remove worktrees without uncommitted changes. Branches stay.",
      schema: z.strictObject({
        task_ids: taskIds,
        archived: z.boolean(),
        stop: z.boolean().optional(),
      }),
      run: (a) => c.archives.set(owner, a.task_ids, a.archived, a.stop),
    }),
  };
}

/** App-only tools for read state and deletion. */
export function taskLifecycleTools(c: Control, owner: string) {
  return {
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
