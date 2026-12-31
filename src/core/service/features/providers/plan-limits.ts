import { providerMetadata } from "../../../shared/providers/metadata.ts";
import {
  currentWindows,
  usedPercent,
} from "../../../shared/providers/plan-usage.ts";
import { within } from "../../platform/timeout.ts";
import { signInMessage } from "./signed-out.ts";
import type { PlanUsageReader, Provider } from "./types.ts";

/** Ends before the stdio proxy's 30 seconds, so one slow read can't hide the rest. */
const READ_WAIT_MS = 20_000;

/** Local time with its UTC offset. */
const localTime = (ms: number) => new Date(ms).toString();

/** The plan limits of the account a worker uses, or why there are none. */
export async function planLimits({ id }: Provider, reader: PlanUsageReader) {
  const usage = await within(
    reader.refreshNow(),
    "The plan usage read timed out",
    READ_WAIT_MS,
  ).catch(() => "unavailable" as const);

  if (typeof usage === "string") {
    const command =
      usage === "signed_out" && providerMetadata(id)?.signInCommand;

    return {
      provider: id,
      status: usage,
      ...(command && { message: signInMessage(command).message }),
    };
  }

  return {
    provider: id,
    status: usage.stale ? "stale" : "available",
    plan: usage.plan,
    read_at: usage.read_at && localTime(usage.read_at),
    limits: currentWindows(usage, Date.now()).map((window) => ({
      label: window.label,
      used_percent: usedPercent(window),
      remaining_percent: Math.max(0, 100 - usedPercent(window)),
      resets_at: window.resetsAt && localTime(window.resetsAt * 1000),
    })),
  };
}
