import { providerMetadata } from "../../../shared/providers/metadata.ts";
import {
  currentWindows,
  usedPercent,
} from "../../../shared/providers/plan-usage.ts";
import { logError } from "../../platform/logging/logger.ts";
import { within } from "../../platform/timeout.ts";
import { signInMessage } from "./signed-out.ts";
import type { AccountDay, PlanUsageReader } from "./types.ts";

/** Ends before the stdio proxy's 30 seconds, so one slow read can't hide the rest. */
const READ_WAIT_MS = 20_000;

/** Local time with its UTC offset. */
const localTime = (time?: number, unitMs = 1) =>
  time === undefined ? undefined : new Date(time * unitMs).toString();

function signedOut(provider: string) {
  const command = providerMetadata(provider)?.signInCommand;

  return {
    provider,
    status: "signed_out",
    ...(command && { message: signInMessage(command).message }),
  };
}

/** The plan limits of the account a worker uses, or why there are none. */
export async function planLimits(provider: string, reader: PlanUsageReader) {
  const usage = await within(
    reader.refreshNow(),
    "The plan usage read timed out",
    READ_WAIT_MS,
  ).catch(() => "unavailable" as const);

  if (usage === "signed_out") return signedOut(provider);
  if (typeof usage === "string") return { provider, status: usage };

  return {
    provider,
    status: usage.stale ? "stale" : "available",
    plan: usage.plan,
    read_at: localTime(usage.read_at),
    limits: currentWindows(usage, Date.now()).map((window) => ({
      label: window.label,
      used_percent: usedPercent(window),
      remaining_percent: Math.max(0, 100 - usedPercent(window)),
      resets_at: localTime(window.resetsAt, 1000),
    })),
  };
}

/** The newest days on which the account a worker uses had token activity, or why there are none. */
export async function accountActivity(
  provider: string,
  read: () => Promise<AccountDay[] | undefined>,
  limit: number,
) {
  try {
    const days = await within(
      read(),
      "The account activity read timed out",
      READ_WAIT_MS,
    );

    if (!days) return signedOut(provider);

    return {
      provider,
      status: "available",
      days: days
        .toSorted((a, b) => b.date.localeCompare(a.date))
        .slice(0, limit),
    };
  } catch (error) {
    logError("provider.account_activity_failed", error, { provider });

    return { provider, status: "unavailable" };
  }
}
