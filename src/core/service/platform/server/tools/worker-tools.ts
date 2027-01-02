import { z } from "zod";

import { tool, type ToolContext } from "./definition.ts";

/** The agent's tool for the installed workers. */
export function agentWorkerTools({ c, owner }: ToolContext) {
  return {
    list_workers: tool({
      title: "List workers",
      readOnly: true,
      description:
        "List providers, profiles, models, and readiness. Pass the task's repository for project models and sign-in. If readiness.ready is false, report readiness.message instead of retrying.",
      schema: z.strictObject({
        repository: z.string().optional(),
        catalog: z
          .enum(["read", "omit", "refresh", "display"])
          .optional()
          .describe(
            "Use omit for readiness alone, display for immediately available suggestions, or refresh to wait for a new read.",
          ),
      }),
      run: (a) => c.availableWorkers(owner, a.repository, a.catalog),
    }),
  };
}
