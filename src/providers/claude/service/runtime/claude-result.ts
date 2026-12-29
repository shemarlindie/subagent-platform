import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";

import { RunError } from "../../../../core/service/features/providers/run-error.ts";
import { unavailableModel } from "../../../../core/shared/providers/model-errors.ts";

/** A failed result carries provider details even when Claude labels its subtype success. */
export function claudeResult(result: SDKResultMessage, missingModel?: string) {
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

  // Its text is the error here, such as an invalid API key.
  if (result.is_error) {
    throw new Error(
      result.result || "Claude reported an error with no message",
    );
  }

  return result.result || "";
}
