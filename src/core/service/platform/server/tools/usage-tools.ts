import { z } from "zod";

import {
  planLimits,
  type MeteredProvider,
} from "../../../features/providers/plan-limits.ts";
import { tool, type ToolContext } from "./definition.ts";

/** The tool for account usage, which the panel also calls to refresh its meter. */
export function agentUsageTools({ c, owner }: ToolContext) {
  return {
    get_usage: tool({
      readOnly: true,
      description:
        "Read the plan limits of the accounts the workers use: how much of each limit is used and left, and when it resets. Omit provider for every worker. Never starts a task or a model turn. Reads each account at most once every 10 seconds. A worker's account can differ from this app's, so for this chat's own plan use the app's usage tool if it has one. status is available, stale (the latest read failed, so the figures are from read_at), signed_out, no_limits or unavailable. Without figures, pass on message, and never report them as zero. Give reset times from resets_at_local. Limits cover all of an account's use, not a task's tokens, cost or context.",
      schema: z.strictObject({ provider: z.string().optional() }),
      run: async ({ provider }) => {
        const workers = [...c.providers.values()].filter(
          (worker): worker is MeteredProvider =>
            !!worker.planUsage && (!provider || worker.id === provider),
        );

        if (provider && !workers.length) {
          throw new Error(`No worker reports plan limits as ${provider}.`);
        }

        const settings = c.settings.shared(owner);

        return {
          worker_accounts: await Promise.all(
            workers.map((worker) => planLimits(worker, settings)),
          ),
        };
      },
    }),
  };
}
