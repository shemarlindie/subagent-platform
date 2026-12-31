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
        `history only: also total each task, project, provider or day. Days are newest first and the others by most tokens. The project ${MISSING_CHECKOUTS} holds tasks whose main checkout is unknown.`,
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
        "Read plan limits, what delegated tasks used, or an account's tokens by date. Omit provider for every worker. Starts no task or model turn. Never report missing figures as zero or combine figures from different modes.\nlimits: how much of each plan limit the workers' accounts have used and left, and when it resets. Reads each account at most once every 10 seconds. A worker's account can differ from this app's, so for this chat's own plan use the app's usage tool if it has one. status is available, stale (the latest read failed, so the figures are from read_at), signed_out (pass on message), no_limits (as with an API key) or unavailable (list_workers may say why). Limits cover all of an account's use, not a task's.\nhistory: totals of the turns that started in a period, archived tasks included. Pass conversation_id null for every conversation, since omitting it can mean only the current chat. summed_runtime_ms adds up turns that can overlap, so it isn't elapsed time. Tokens and cost include child agents and compaction. cost_usd is Claude's estimate, and Codex reports no cost. gaps counts turns whose figures are missing or can be partial, so mention them with the totals. turns_with_partial_tokens can be short: they ran before this app counted child agents and compaction, a child was still running at the last count, or the worker's figures were incomplete. interrupted_turns can be short of tokens. Never counted: a response cut off by interrupting Codex or by a Claude turn ending before its background child, and Codex's automatic approval reviews. unfinished_turns, still running or lost to a restart, have no runtime.\naccount_activity: each date's total tokens for a worker's account across all apps, newest first, without idle dates. Only Codex with a ChatGPT sign-in reports it. Never attribute it to delegated tasks.\nTo see how full a task's context is, read context_usage in get_task's provider_options.",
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
