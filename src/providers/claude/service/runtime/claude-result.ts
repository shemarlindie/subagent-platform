import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";

import { RunError } from "../../../../core/service/features/providers/run-error.ts";
import type { RunContext } from "../../../../core/service/features/providers/types.ts";
import { logEvent } from "../../../../core/service/platform/logging/logger.ts";
import { unavailableModel } from "../../../../core/shared/providers/model-errors.ts";

/** A failed result carries provider details even when Claude labels its subtype success. */
export function claudeResult(
  c: RunContext,
  result: SDKResultMessage,
  launched: number,
  missingModel?: string,
) {
  logEvent("info", "provider.result", {
    subtype: result.subtype,
    is_error: result.is_error,
    duration_ms: performance.now() - launched,
    api_duration_ms: result.duration_api_ms,
    input_tokens: result.usage.input_tokens,
    output_tokens: result.usage.output_tokens,
    cache_read_tokens: result.usage.cache_read_input_tokens,
    cache_creation_tokens: result.usage.cache_creation_input_tokens,
    cost_usd: result.total_cost_usd,
    turn_count: result.num_turns,
    credential_expires_at: result.credential_expires_at,
  });

  if ("startup_failure_reason" in result && result.startup_failure_reason) {
    logEvent("warn", "provider.startup_refused", {
      reason: result.startup_failure_reason,
    });

    c.promptHeld();
    throw new Error(result.errors.join("; "));
  }

  if (missingModel && result.is_error) {
    const details =
      result.subtype === "success" ? result.result : result.errors.join("; ");

    throw new Error(unavailableModel(missingModel, details));
  }

  if (result.subtype !== "success") {
    throw new RunError(
      result.subtype === "error_max_budget_usd"
        ? "cost_budget_exhausted"
        : result.subtype,
      result.errors.join("; "),
    );
  }

  if (result.is_error) {
    throw new Error(
      result.result || "Claude reported an error with no message",
    );
  }

  return result.result || "";
}
