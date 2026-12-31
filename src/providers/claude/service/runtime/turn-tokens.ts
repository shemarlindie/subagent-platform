import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

import type { RunContext } from "../../../../core/service/features/providers/types.ts";
import type { TurnTokens } from "../../../../core/shared/tasks/model.ts";

// The SDK types leave this field out. Its documented `modelUsage` keeps
// counting across a resumed session, and `usage` covers only the main agent.
const resultUsage = z.object({
  model_usage_since_last_result: z.record(
    z.string(),
    z.object({
      inputTokens: z.number(),
      cacheReadInputTokens: z.number(),
      cacheCreationInputTokens: z.number(),
      outputTokens: z.number(),
    }),
  ),
});

/** Adds up the tokens of every model call in a turn, which can have several results. */
export function turnTokens(c: Pick<RunContext, "tokensUsed">) {
  const total: TurnTokens = {
    input: 0,
    cache_read: 0,
    cache_write: 0,
    output: 0,
  };

  return (result: SDKResultMessage) => {
    const usage = resultUsage.safeParse(result).data;
    if (!usage) total.partial = true;

    for (const model of Object.values(
      usage?.model_usage_since_last_result ?? {},
    )) {
      total.input += model.inputTokens;
      total.cache_read += model.cacheReadInputTokens;
      total.cache_write += model.cacheCreationInputTokens;
      total.output += model.outputTokens;
    }

    c.tokensUsed(total);
  };
}
