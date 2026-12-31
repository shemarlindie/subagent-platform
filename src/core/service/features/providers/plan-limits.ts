import { providerMetadata } from "../../../shared/providers/metadata.ts";
import {
  currentWindows,
  usedPercent,
  type PlanUsage,
} from "../../../shared/providers/plan-usage.ts";
import { within } from "../../platform/timeout.ts";
import { signedOutReadiness } from "./signed-out.ts";
import type { PlanUsageGap, PlanUsageReader, Provider } from "./types.ts";

/** Ends before the stdio proxy's 30 seconds, so one slow read can't hide the rest. */
const READ_WAIT_MS = 20_000;

/** A provider that reports its account's plan usage. */
export type MeteredProvider = Provider & { planUsage: PlanUsageReader };

/**
 * The plan limits of the account a worker uses, or why there are none. Reads
 * the account without starting a turn, as often as the panel's meter may.
 */
export async function planLimits({ id, metadata, planUsage }: MeteredProvider) {
  const usage = await within(planUsage.refreshNow(), "", READ_WAIT_MS).catch(
    () => "unavailable" as const,
  );

  if (typeof usage !== "string") {
    return { provider: id, ...measuredLimits(usage) };
  }

  const known = providerMetadata(id, metadata);

  const message = gapMessage(
    usage,
    known?.displayName ?? id,
    known?.signInCommand,
  );

  return { provider: id, status: usage, message };
}

const instant = (time?: number, unitMs = 1) =>
  time === undefined ? undefined : new Date(time * unitMs);

function measuredLimits(usage: PlanUsage) {
  const { plan, read_at, stale } = usage;

  return {
    status: stale ? "stale" : "available",
    plan,
    read_at: instant(read_at)?.toISOString(),
    limits: currentWindows(usage, Date.now()).map((window) => {
      const used = usedPercent(window);
      const reset = instant(window.resetsAt, 1000);

      return {
        label: window.label,
        used_percent: used,
        remaining_percent: Math.max(0, 100 - used),
        ...(reset && {
          resets_at: reset.toISOString(),
          resets_at_local: reset.toString(),
        }),
      };
    }),
  };
}

function gapMessage(
  gap: PlanUsageGap,
  name: string,
  signInCommand = "its CLI's sign-in command",
) {
  switch (gap) {
    case "signed_out":
      return signedOutReadiness({ ready: false, details: {} }, signInCommand)
        .message;
    case "no_limits":
      return `${name} reports no plan limits for this account, as with an API key.`;
    case "unavailable":
      return `Couldn't read ${name}'s plan limits. Check its readiness with list_workers, or try again later.`;
  }
}
