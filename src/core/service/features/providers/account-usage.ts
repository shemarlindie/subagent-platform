import { providerMetadata } from "../../../shared/providers/metadata.ts";
import {
  currentWindows,
  usedPercent,
} from "../../../shared/providers/plan-usage.ts";
import { logError } from "../../platform/logging/logger.ts";
import { within } from "../../platform/timeout.ts";
import { signInMessage } from "./signed-out.ts";
import type {
  AccountActivityGap,
  AccountDay,
  PlanUsageGap,
  PlanUsageReader,
} from "./types.ts";

/** Ends before the stdio proxy's 30 seconds, so one slow read can't hide the rest. */
const READ_WAIT_MS = 20_000;

/** Local time with its UTC offset. */
const localTime = (time?: number, unitMs = 1) =>
  time === undefined ? undefined : new Date(time * unitMs).toString();

/** Why an account has no figures, with how to sign in when that is missing. */
function missing(provider: string, status: PlanUsageGap) {
  const command =
    status === "signed_out" && providerMetadata(provider)?.signInCommand;

  return {
    provider,
    status,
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

  if (typeof usage === "string") return missing(provider, usage);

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
  read: () => Promise<AccountDay[] | AccountActivityGap>,
  limit: number,
) {
  try {
    const days = await within(
      read(),
      "The account activity read timed out",
      READ_WAIT_MS,
    );

    if (typeof days === "string") return missing(provider, days);

    return {
      provider,
      status: "available",
      days: days
        .toSorted((a, b) => b.date.localeCompare(a.date))
        .slice(0, limit),
    };
  } catch (error) {
    logError("provider.account_activity_failed", error, { provider });

    return missing(provider, "unavailable");
  }
}
