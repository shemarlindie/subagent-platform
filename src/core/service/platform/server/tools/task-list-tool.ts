import { z } from "zod";

import { MISSING_CHECKOUTS } from "../../../../shared/projects/project-key.ts";
import { roles, statuses } from "../../../../shared/tasks/model.ts";
import { taskSummary } from "../../../../shared/tasks/task-list.ts";
import { countTasks } from "../../../features/tasks/storage/task-counts.ts";
import type { TaskFilters } from "../../../features/tasks/storage/task-rows.ts";
import {
  taskListFilters,
  taskListInput,
  tool,
  type ToolContext,
} from "./definition.ts";

/** A time as stored: ISO in UTC. Piped, so the tool's schema stays a plain string. */
const time = z
  .string()
  .pipe(z.iso.datetime({ offset: true }))
  .transform((value) => new Date(value).toISOString());

// These have no defaults. The stdio proxy forwards defaults, and an older
// service still draining after an update rejects fields it doesn't know.
const listInput = taskListInput.extend({
  statuses: z.array(z.enum(statuses)).min(1).optional(),
  provider: z.string().min(1).optional(),
  worker_profile: z.enum(roles).optional(),
  updated_since: time.optional().describe("ISO 8601 time with a UTC offset."),
  updated_before: time.optional(),
  unread: z
    .boolean()
    .optional()
    .describe("Whether the user has unread activity in the task."),
  pinned: z.boolean().optional(),
  mode: z
    .enum(["summaries", "counts"])
    .optional()
    .describe(
      "summaries (default) lists the tasks. counts returns the total and the number of tasks by status and archive state, without empty groups.",
    ),
});

/** The agent's list, search and count of tasks. */
export const listTasksTool = ({ c, owner }: ToolContext) =>
  tool({
    readOnly: true,
    conversation: "chat",
    description: `List, search or count your tasks, newest first. null conversation_id means all conversations, and omitting it can mean only the current chat. repository is one exact checkout. project is a main checkout with its linked worktrees, or ${MISSING_CHECKOUTS} for tasks whose main checkout is unknown. search finds one phrase, ignoring case, in titles, descriptions, worker profiles, IDs, checkout paths and launch branches. Each summary has the task's status, turn, the kind of any pending_input, error, queued message count, plan progress (done, total and the current step) and an excerpt of its latest reply. Every task stays open until it is archived, whatever its status. If the user asks for similar open tasks before starting work, show the matches and wait for their choice. Never resume a task on a title match alone. Read a task's full state with get_task and its conversation with list_messages.`,
    schema: listInput,
    run: ({ mode, ...a }) => {
      const filters: TaskFilters = {
        ...taskListFilters(a),
        search: a.search,
        statuses: a.statuses,
        provider: a.provider,
        profile: a.worker_profile,
        updatedSince: a.updated_since,
        updatedBefore: a.updated_before,
        unread: a.unread,
        pinned: a.pinned,
      };

      // The host can fill in the chat, so name what was read.
      const scope = { ...a, conversation_id: filters.conversation ?? null };

      if (mode === "counts") {
        return { scope, ...countTasks(c.store, owner, filters) };
      }

      return c.store
        .list(owner, filters)
        .map(({ task, reply, archivedAt }) =>
          taskSummary(task, reply, archivedAt),
        );
    },
  });
