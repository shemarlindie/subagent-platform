import type {
  AccountInfo,
  query,
  SDKControlGetUsageResponse,
  SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { expect, onTestFinished, test, vi } from "vitest";

import { readyClaudeCli } from "../../../../../tests/support/claude-cli.ts";
import {
  claudePlanUsage,
  ClaudePlanUsage,
  PLAN_USAGE_INTERVAL_MS,
} from "./plan-usage.ts";

const usage = (fiveHour: number) =>
  ({
    subscription_type: "pro",
    rate_limits_available: true,
    rate_limits: {
      five_hour: {
        utilization: fiveHour,
        resets_at: "1970-01-01T01:00:00.000Z",
      },
      seven_day: { utilization: 18, resets_at: null },
      seven_day_opus: { utilization: 31, resets_at: null },
      model_scoped: [
        { display_name: "Fable", utilization: 7, resets_at: null },
      ],
    },
  }) as unknown as SDKControlGetUsageResponse;

test("plan usage lists each window as a fraction, preferring per-model rows", () => {
  expect(claudePlanUsage(usage(42))?.windows).toMatchObject([
    { id: "five_hour", utilization: 0.42, resetsAt: 3600 },
    { id: "seven_day", utilization: 0.18 },
    { id: "seven_day_fable", utilization: 0.07 },
  ]);

  const none = { ...usage(0), rate_limits_available: false, rate_limits: null };
  expect(claudePlanUsage(none)).toBeNull();
});

test("reads run one at a time, wait for the interval and keep only the same account's value on failure", async () => {
  vi.useFakeTimers({ now: 0 });
  onTestFinished(() => void vi.useRealTimers());

  let account: AccountInfo = { email: "a@example.com" };
  const read = vi.fn(async () => usage(10));

  const launch = () => ({
    initializationResult: async () => ({ account }),
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: read,
    close() {},
  });

  const reader = new ClaudePlanUsage(
    launch as unknown as typeof query,
    readyClaudeCli,
  );

  const shown = () => reader.current()?.windows[0]?.utilization;

  // Nothing shows a read without a watcher.
  reader.refresh();
  await vi.advanceTimersByTimeAsync(0);
  expect(read).not.toHaveBeenCalled();

  const watcher = vi.fn();
  reader.watch(watcher);

  // A user's request starts the first read, which others share.
  const first = reader.refreshNow();
  expect(reader.refreshNow()).toBe(first);
  // Requests while it runs are served by one later read.
  reader.refresh();
  reader.refresh();
  await first;
  expect(shown()).toBe(0.1);

  read.mockResolvedValue(usage(60));
  await vi.advanceTimersByTimeAsync(PLAN_USAGE_INTERVAL_MS - 1);
  expect(read).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(shown()).toBe(0.6);
  expect(watcher).toHaveBeenCalledTimes(2);

  // Only the meter takes a session's event, whose account may be a previous one.
  reader.fromMessage({
    type: "rate_limit_event",
    rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.9 } } },
  } as unknown as SDKMessage);

  expect(shown()).toBe(0.9);

  expect(await reader.refreshNow()).toHaveProperty(
    "windows.0.utilization",
    0.6,
  );

  expect(read).toHaveBeenCalledTimes(2);

  // The limits apply, but the CLI couldn't fetch them.
  read.mockResolvedValue({ ...usage(60), rate_limits: null });
  await vi.advanceTimersByTimeAsync(PLAN_USAGE_INTERVAL_MS);

  expect(await reader.refreshNow()).toMatchObject({
    stale: true,
    read_at: PLAN_USAGE_INTERVAL_MS,
  });

  expect(shown()).toBe(0.6);

  account = { email: "b@example.com" };
  await vi.advanceTimersByTimeAsync(PLAN_USAGE_INTERVAL_MS);
  expect(await reader.refreshNow()).toBe("unavailable");

  account = { apiProvider: "firstParty", tokenSource: "none" };
  await vi.advanceTimersByTimeAsync(PLAN_USAGE_INTERVAL_MS);
  expect(await reader.refreshNow()).toBe("signed_out");
});
