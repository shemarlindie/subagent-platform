import { z } from "zod";

import { roles, statuses } from "../../../../shared/tasks/model.ts";
import { taskSummary } from "../../../../shared/tasks/task-list.ts";
import { attentionSummary } from "../../../features/tasks/conversation/attention.ts";
import { countTasks } from "../../../features/tasks/storage/task-counts.ts";
import {
  compactTasks,
  taskPage,
} from "../../../features/tasks/storage/task-pages.ts";
import type { TaskFilters } from "../../../features/tasks/storage/task-rows.ts";
import { taskListInput, time, tool, type ToolContext } from "./definition.ts";
import { taskScope, taskScopeInput } from "./task-scope.ts";

const PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

const listInput = taskScopeInput.extend({
  ...taskListInput,
  // The rest have no defaults. The stdio proxy forwards defaults, and an older
  // service still draining after an update rejects fields it doesn't know.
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
export const listTasksTool = (context: ToolContext) => {
  const { c, owner } = context;

  return tool({
    title: "List tasks",
    readOnly: true,
    description:
      "List, search, or count tasks, newest first. search finds one phrase in titles, descriptions, IDs, paths, and branches. Tasks stay open until archived. Don't continue a task just because its title matches.",
    schema: listInput,
    run: async ({ mode, limit, cursor, ...input }, request) => {
      const { scope, project, repository, ...rest } = input;

      const scoped = await taskScope(
        context,
        { scope, project, repository },
        request,
      );

      const filters: TaskFilters = { ...rest, ...scoped };

      // The chat's project can be filled in, so name what was read.
      const read = { ...input, project: scoped.project };

      if (mode === "counts") {
        return { filters: read, ...countTasks(c.store, owner, filters) };
      }

      if (mode === "attention") {
        return {
          filters: read,
          covers:
            scope === "chat"
              ? "Only this chat. If the user asked about the whole project, use scope project."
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
        filters: read,
        tasks:
          mode === "compact"
            ? compactTasks(c.store, owner, ids)
            : summaries({ ids }),
        ...next,
      };
    },
  });
};
