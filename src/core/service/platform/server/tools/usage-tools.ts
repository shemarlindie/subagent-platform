import { z } from "zod";

import { planLimits } from "../../../features/providers/plan-limits.ts";
import { tool, type ToolContext } from "./definition.ts";

/** The tool for account usage, which the panel also calls to refresh its meter. */
export function agentUsageTools({ c }: ToolContext) {
  return {
    get_usage: tool({
      readOnly: true,
      description:
        "Read how much of each plan limit the workers' accounts have used and left, and when it resets. Omit provider for every worker. Starts no task or model turn, and reads each account at most once every 10 seconds. A worker's account can differ from this app's, so for this chat's own plan use the app's usage tool if it has one. status is available, stale (the latest read failed, so the figures are from read_at), signed_out (pass on message), no_limits (as with an API key) or unavailable (list_workers may say why). Never report missing figures as zero. Limits cover all of an account's use, not a task's tokens, cost or context.",
      schema: z.strictObject({ provider: z.string().optional() }),
      run: async ({ provider }) => {
        const reads = [...c.providers.values()].flatMap((worker) =>
          worker.planUsage && worker.id === (provider ?? worker.id)
            ? [planLimits(worker, worker.planUsage)]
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
