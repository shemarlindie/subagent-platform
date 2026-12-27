import { providerMetadata } from "../../../core/shared/providers/metadata.ts";
import type { Worker } from "../../app/state/types.ts";

const UNSUPPORTED = "Turn off the cost limit to use this worker.";

export function costNote(
  provider: Worker | undefined,
  workersReady: boolean,
  mode: string,
) {
  if (!provider) {
    return workersReady
      ? "Choose a worker to see whether it supports cost limits."
      : "Checking cost limit support.";
  }

  if (mode === "none") return undefined;

  if (!provider.capabilities.cost_budget) return UNSUPPORTED;

  return providerMetadata(provider.provider, provider.metadata)?.costBudgetHelp;
}

export const validateCost = (mode: string, value: unknown) =>
  mode === "none" ||
  (typeof value === "number" && Number.isFinite(value) && value > 0) ||
  "Enter a cost limit greater than zero.";

export const validateCostMode = (mode: string, provider?: Worker) =>
  mode === "none" || Boolean(provider?.capabilities.cost_budget) || UNSUPPORTED;
