import type { ActivityRateLimitWindow } from "./activity/presentation-contract.ts";

/** How much of the account's plan usage limits a provider last read as used. */
export interface PlanUsage {
  provider?: string;
  /** Fetch a new measurement at reset when the account does not guarantee a zero balance. */
  refresh_on_reset?: true;
  /** The subscription, such as `pro`, when the provider names it. */
  plan?: string;
  /** Each limit window, the shortest first. */
  windows: ActivityRateLimitWindow[];
  /** When the provider last read the quota successfully, in epoch milliseconds. */
  read_at?: number;
  /** The latest refresh failed and the windows are from the previous reading. */
  stale?: true;
}

/** A window's used share as a whole percentage. */
export const usedPercent = (window: ActivityRateLimitWindow) =>
  Math.round(window.utilization * 100);

/**
 * The windows as of `now`, where one whose reset time has passed counts as
 * unused unless the reading is stale.
 */
export const currentWindows = (usage: PlanUsage, now: number) =>
  usage.windows.map((window) =>
    !usage.refresh_on_reset &&
    !usage.stale &&
    window.resetsAt !== undefined &&
    window.resetsAt * 1000 <= now
      ? { id: window.id, label: window.label, utilization: 0 }
      : window,
  );
