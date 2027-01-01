import { z } from "zod";

import { tool, type ToolContext } from "./definition.ts";

/** The agent's tool for the installed workers. */
export function agentWorkerTools({ c, owner }: ToolContext) {
  return {
    list_workers: tool({
      title: "List workers",
      readOnly: true,
      description:
        "List installed providers, profiles and capabilities. Pass the task's repository for project models, sign-in and managed limits. Before approval, model choices come from global settings and readiness checks only the installation. When readiness.ready is false, report readiness.message to the user instead of retrying. An explicitly requested blocked choice fails. A blocked saved permission can have a fallback. The worker enforces policy when it runs.",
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
