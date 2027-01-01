import { z } from "zod";

import { MISSING_CHECKOUTS } from "../../../../shared/projects/project-key.ts";
import { roles, statuses } from "../../../../shared/tasks/model.ts";
import { taskSummary } from "../../../../shared/tasks/task-list.ts";
import { attentionSummary } from "../../../features/tasks/conversation/attention.ts";
import { countTasks } from "../../../features/tasks/storage/task-counts.ts";
import {
  compactTasks,
  taskPage,
} from "../../../features/tasks/storage/task-pages.ts";
import type { TaskFilters } from "../../../features/tasks/storage/task-rows.ts";
import { taskListInput, tool, type ToolContext } from "./definition.ts";

const PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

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
  updated_since: time
    .optional()
    .describe("At or after this ISO 8601 time with a UTC offset."),
  updated_before: time.optional().describe("Before this time."),
  unread: z
    .boolean()
    .optional()
    .describe("Whether the user has unread activity in the task."),
  pinned: z.boolean().optional(),
  mode: z
    .enum(["summaries", "compact", "counts", "attention"])
    .optional()
    .describe(
      "summaries (default) adds progress and reply excerpts. compact lists only what identifies each task, when it last changed and what needs attention. counts returns the total and the number of tasks by status and archive state, without empty groups. attention lists what needs the user, then what they missed.",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .optional()
    .describe(`Page size, ${PAGE_SIZE} by default.`),
  cursor: z
    .string()
    .min(1)
    .optional()
    .describe("next_cursor from the previous page, with the same filters."),
});

/** The agent's list, search and count of tasks. */
export const listTasksTool = ({ c, owner }: ToolContext) =>
  tool({
    readOnly: true,
    conversation: "chat",
    description: `List, search or count your tasks, newest first. null conversation_id means all conversations, and omitting it can mean only the current chat. repository is one exact checkout. project is a main checkout with its linked worktrees, or ${MISSING_CHECKOUTS} for tasks whose main checkout is unknown. search finds one phrase, ignoring case, in titles, descriptions, worker profiles, IDs, checkout paths and launch branches. Find tasks with mode compact, which returns { scope, tasks, next_cursor } a page at a time, as do summaries with limit or cursor. Each summary has the task's status, turn, the kind of any pending_input, error, queued message count, plan progress (done, total and the current step) and an excerpt of its latest reply. Every task stays open until it is archived, whatever its status. If the user asks for similar open tasks before starting work, show the matches and wait for their choice. Never resume a task on a title match alone. Read a task's full state with get_task and its conversation with list_messages.`,
    schema: listInput,
    run: ({ mode, limit, cursor, conversation_id, repository, ...rest }) => {
      const filters: TaskFilters = {
        ...rest,
        conversation: conversation_id || undefined,
        repository: repository || undefined,
      };

      // The host can fill in the chat, so name what was read.
      const scope = {
        ...rest,
        conversation_id: filters.conversation ?? null,
        repository: filters.repository ?? null,
      };

      if (mode === "counts") {
        return { scope, ...countTasks(c.store, owner, filters) };
      }

      if (mode === "attention") {
        if (!filters.conversation && conversation_id !== null) {
          throw new Error(
            "This chat's ID is unknown, so its tasks can't be summarized.",
          );
        }

        return {
          scope,
          covers: filters.conversation
            ? "Only this chat. If the user asked about the whole project, tell them that."
            : undefined,
          ...attentionSummary(c, owner, filters, limit ?? PAGE_SIZE),
        };
      }

      const summaries = (matching: TaskFilters) =>
        c.store
          .list(owner, matching)
          .map(({ task, reply, archivedAt }) =>
            taskSummary(task, reply, archivedAt),
          );

      if (mode !== "compact" && !limit && !cursor) return summaries(filters);

      const { ids, ...next } = taskPage(c.store, owner, filters, {
        cursor,
        limit: limit ?? PAGE_SIZE,
      });

      return {
        scope,
        tasks:
          mode === "compact"
            ? compactTasks(c.store, owner, ids)
            : summaries({ ids }),
        ...next,
      };
    },
  });
