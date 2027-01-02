import { z } from "zod";

import { MISSING_CHECKOUTS } from "../../../../shared/projects/project-key.ts";
import { planLimits } from "../../../features/providers/plan-limits.ts";
import type { TaskFilters } from "../../../features/tasks/storage/task-rows.ts";
import {
  taskUsage,
  usageGroups,
} from "../../../features/tasks/storage/task-usage.ts";
import {
  time,
  tool,
  type ToolContext,
  type ToolRequest,
} from "./definition.ts";
import { taskScope, taskScopeInput } from "./task-scope.ts";

const usageInput = taskScopeInput.extend({
  provider: z.string().min(1).optional(),
  mode: z
    .enum(["limits", "history"])
    .optional()
    .describe(
      "limits (default) takes only provider. The other parameters apply to history.",
    ),
  task_id: z
    .string()
    .min(1)
    .optional()
    .describe("One task, in any chat or project."),
  since: time
    .optional()
    .describe(
      "Turns that started at or after this ISO 8601 time. Use the user's UTC offset for days and weeks.",
    ),
  before: time.optional().describe("Turns that started before this time."),
  group_by: z
    .enum(usageGroups)
    .optional()
    .describe(
      `Also total each task, project, provider or day. Days are newest first and the others by most runtime. The project ${MISSING_CHECKOUTS} holds tasks whose main checkout is unknown.`,
    ),
  time_zone: z
    .string()
    .optional()
    .describe("IANA time zone that splits days, this computer's by default."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Most groups to return, 10 by default."),
});

/** The tool for account and task usage. The panel also calls it to refresh its meter. */
export function agentUsageTools(context: ToolContext) {
  const { c, owner } = context;

  /** Reads only what the service recorded, so it never waits on a provider. */
  async function history(
    input: z.output<typeof usageInput>,
    request: ToolRequest,
  ) {
    const { task_id, provider, since, before, group_by } = input;

    // An unknown task fails instead of looking unused.
    if (task_id) c.store.get(task_id, owner);

    const filters: TaskFilters = {
      ...(task_id
        ? { ids: [task_id], repository: input.repository || undefined }
        : await taskScope(context, input, request)),
      provider,
    };

    return {
      filters: {
        ...(task_id
          ? { task_id }
          : { scope: input.scope, project: filters.project }),
        repository: filters.repository,
        provider,
        since,
        before,
      },
      ...taskUsage(
        c.store,
        owner,
        filters,
        { since, before },
        group_by && {
          by: group_by,
          limit: input.limit ?? 10,
          timeZone: input.time_zone,
        },
      ),
    };
  }

  return {
    get_usage: tool({
      title: "Check usage",
      additional: true,
      readOnly: true,
      description:
        "Read plan limits or task history. Never report missing figures as zero.\nlimits: what the workers' accounts have used and left, including use outside these tasks. For this chat's own plan, use the app's usage tool if it has one. stale figures are from read_at.\nhistory: turns, runtime, and cost of delegated tasks, including archived ones. There are no token counts. summed_runtime_ms adds up turns that can overlap. Only Claude reports cost_usd, an estimate, so don't compare workers by cost. Mention gaps, the turns missing a figure.",
      schema: usageInput,
      run: async (input, request) => {
        if (input.mode === "history") return history(input, request);
        const { provider } = input;

        const reads = [...c.providers].flatMap(([id, { planUsage }]) =>
          planUsage && (provider === undefined || id === provider)
            ? [planLimits(id, planUsage)]
            : [],
        );

        if (provider !== undefined && !reads.length) {
          throw new Error(`No worker reports plan limits as ${provider}.`);
        }

        return { worker_accounts: await Promise.all(reads) };
      },
    }),
  };
}
