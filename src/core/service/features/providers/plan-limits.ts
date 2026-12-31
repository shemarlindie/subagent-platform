import { providerMetadata } from "../../../shared/providers/metadata.ts";
import {
  usedPercent,
  type PlanUsage,
} from "../../../shared/providers/plan-usage.ts";
import type { SharedSettings } from "../../../shared/settings/settings-schema.ts";
import { signedOutReadiness } from "./signed-out.ts";
import type { PlanUsageReader, Provider } from "./types.ts";

/** A provider that reports its account's plan usage. */
export type MeteredProvider = Provider & { planUsage: PlanUsageReader };

/**
 * The plan limits of the account a worker uses, or why there are none. Reads
 * the account without starting a turn, as often as the panel's meter may.
 */
export async function planLimits(
  worker: MeteredProvider,
  settings: SharedSettings,
) {
  await worker.planUsage.refreshNow(settings);
  const usage = worker.planUsage.current(settings);

  return {
    provider: worker.id,
    ...(usage?.windows.length
      ? measuredLimits(usage)
      : await missingLimits(worker, usage, settings)),
  };
}

const instant = (time?: number, unitMs = 1) =>
  time === undefined ? undefined : new Date(time * unitMs);

function measuredLimits({ plan, windows, read_at, stale }: PlanUsage) {
  return {
    status: stale ? "stale" : "available",
    plan,
    read_at: instant(read_at)?.toISOString(),
    limits: windows.map((window) => {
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

async function missingLimits(
  worker: MeteredProvider,
  usage: PlanUsage | null | undefined,
  settings: SharedSettings,
) {
  const metadata = providerMetadata(worker.id, worker.metadata);
  const name = metadata?.displayName ?? worker.id;

  if (worker.planUsage.signedOut && metadata?.signInCommand) {
    const { message } = signedOutReadiness(
      { ready: false, details: {} },
      metadata.signInCommand,
    );

    return { status: "signed_out", message };
  }

  const readiness = await worker.readiness?.({}, undefined, settings);

  if (readiness && !readiness.ready) {
    return { status: "unavailable", message: readiness.message };
  }

  if (usage === null) {
    return {
      status: "no_limits",
      message: `${name} reports no plan limits for this account, as with an API key.`,
    };
  }

  return {
    status: "unavailable",
    message: `Couldn't read ${name}'s plan limits. Try again later.`,
  };
}
