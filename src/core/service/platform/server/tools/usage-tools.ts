import { z } from "zod";

import { MISSING_CHECKOUTS } from "../../../../shared/projects/project-key.ts";
import {
  accountActivity,
  planLimits,
} from "../../../features/providers/account-usage.ts";
import type { Provider } from "../../../features/providers/types.ts";
import {
  taskUsage,
  usageGroups,
} from "../../../features/tasks/storage/task-usage.ts";
import { taskListInput, time, tool, type ToolContext } from "./definition.ts";

const usageInput = taskListInput
  .pick({ conversation_id: true, repository: true, project: true })
  .extend({
    provider: z.string().min(1).optional(),
    mode: z
      .enum(["limits", "history", "account_activity"])
      .optional()
      .describe("limits by default."),
    task_id: z
      .string()
      .min(1)
      .optional()
      .describe("history only: one task, in any conversation."),
    since: time
      .optional()
      .describe(
        "history only: turns that started at or after this ISO 8601 time. Use the user's UTC offset for days and weeks.",
      ),
    before: time
      .optional()
      .describe("history only: turns that started before this time."),
    group_by: z
      .enum(usageGroups)
      .optional()
      .describe(
        `history only: also total each task, project, provider or day. Days are newest first and the others by most runtime. The project ${MISSING_CHECKOUTS} holds tasks whose main checkout is unknown.`,
      ),
    time_zone: z
      .string()
      .optional()
      .describe(
        "history only: IANA time zone that splits days, this computer's by default.",
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe("Most groups or account days to return, 10 by default."),
  });

/** The tool for account and task usage. The panel also calls it to refresh its meter. */
export function agentUsageTools({ c, owner }: ToolContext) {
  /** Reads the account of every worker, or of `provider` alone, that can report it. */
  async function accounts<T>(
    provider: string | undefined,
    label: string,
    read: (id: string, worker: Provider) => Promise<T> | undefined,
  ) {
    const reads = [...c.providers]
      .filter(([id]) => provider === undefined || id === provider)
      .flatMap(([id, worker]) => read(id, worker) ?? []);

    if (provider !== undefined && !reads.length) {
      throw new Error(`No worker reports ${label} as ${provider}.`);
    }

    return Promise.all(reads);
  }

  /** Reads only what the service recorded, so it never waits on a provider. */
  function history(input: z.output<typeof usageInput>, limit: number) {
    const { task_id, provider, project, since, before, group_by, time_zone } =
      input;

    // An unknown task fails instead of looking unused.
    if (task_id) c.store.get(task_id, owner);

    const filters = {
      // The host can fill in the chat, which a named task doesn't need.
      conversation: (!task_id && input.conversation_id) || undefined,
      repository: input.repository || undefined,
      project,
      provider,
      ids: task_id ? [task_id] : undefined,
    };

    return {
      scope: {
        task_id,
        conversation_id: filters.conversation ?? null,
        repository: filters.repository ?? null,
        project,
        provider,
        since,
        before,
      },
      ...taskUsage(
        c.store,
        owner,
        filters,
        { since, before },
        group_by && { by: group_by, limit, timeZone: time_zone },
      ),
    };
  }

  return {
    get_usage: tool({
      readOnly: true,
      conversation: "chat",
      description:
        "Read plan limits, task history or account activity. Never report missing figures as zero.\nlimits: how much of each plan limit the workers' accounts have used and left, and when it resets. Covers all of an account's use, not a task's. A worker's account can differ from this app's, so for this chat's own plan use the app's usage tool if it has one. status is available, stale (figures are from read_at), signed_out (pass on message), no_limits (as with an API key) or unavailable (list_workers may say why).\nhistory: turns, runtime and cost of delegated tasks, archived ones included. Token counts for tasks aren't available. Omitting conversation_id can mean this chat. Pass null for all chats. summed_runtime_ms adds up turns that can overlap, so it isn't elapsed time. cost_usd is an estimate that only Claude reports, so never compare workers by cost. Mention gaps, the turns missing a figure.\naccount_activity: a Codex account's token totals across all apps, newest active dates first. Needs a ChatGPT sign-in. Never attribute them to tasks.",
      schema: usageInput,
      run: async (input) => {
        const { mode, provider, limit = 10 } = input;
        if (mode === "history") return history(input, limit);

        if (mode === "account_activity") {
          return {
            account_activity: await accounts(
              provider,
              "account activity",
              (id, worker) =>
                worker.accountActivity &&
                accountActivity(id, worker.accountActivity, limit),
            ),
          };
        }

        return {
          worker_accounts: await accounts(
            provider,
            "plan limits",
            (id, { planUsage }) => planUsage && planLimits(id, planUsage),
          ),
        };
      },
    }),
  };
}
