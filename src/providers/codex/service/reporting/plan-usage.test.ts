import { expect, it, onTestFinished, vi } from "vitest";

import { CodexPlanUsage } from "./plan-usage.ts";

it("keeps distinct account buckets and distinguishes absent windows from zero usage", async () => {
  const reader = new CodexPlanUsage(async () => ({
    scope: "a",
    limits: {
      rateLimits: {},
      rateLimitsByLimitId: {
        other: {
          secondary: {
            usedPercent: 20,
            windowDurationMins: 10080,
            resetsAt: 4321,
          },
        },
        codex: {
          primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: null },
          secondary: null,
        },
      },
    },
  }));

  reader.followAccount("a");
  await reader.refreshNow();

  expect(reader.current()?.windows).toEqual([
    {
      id: "codex-primary",
      label: "codex 5h",
      durationMinutes: 300,
      utilization: 0,
    },
    {
      id: "other-secondary",
      label: "other 7d",
      durationMinutes: 10080,
      utilization: 0.2,
      resetsAt: 4321,
    },
  ]);
});

it("retries a first failure and keeps the last successful quota and time until recovery", async () => {
  vi.useFakeTimers({ now: 0 });
  onTestFinished(() => void vi.useRealTimers());

  const reading = (usedPercent: number) => ({
    scope: "a",
    limits: { rateLimits: { primary: { usedPercent } } },
  });

  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(reading(0))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(reading(25))
    .mockResolvedValueOnce({ scope: "a", limits: { rateLimits: {} } });

  const reader = new CodexPlanUsage(read);
  reader.followAccount("a");
  await reader.refreshNow();
  expect(reader.current()).toEqual({ provider: "codex", windows: [] });

  const retry = reader.refreshNow();
  expect(reader.refreshNow()).toBe(retry);
  vi.advanceTimersByTime(9_999);
  expect(read).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  await retry;
  const success = reader.current();

  expect(success).toMatchObject({
    refresh_on_reset: true,
    read_at: 10_000,
    windows: [{ utilization: 0 }],
  });

  vi.advanceTimersByTime(300_000);
  reader.current();
  await reader.refreshNow();
  expect(reader.current()).toEqual({ ...success, stale: true });

  vi.advanceTimersByTime(29_999);
  reader.current();
  expect(read).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(1);
  reader.current();
  expect(read).toHaveBeenCalledTimes(4);
  await reader.refreshNow();

  expect(reader.current()).toMatchObject({
    read_at: 340_000,
    windows: [{ utilization: 0.25 }],
  });

  expect(reader.current()?.stale).toBeUndefined();

  vi.advanceTimersByTime(10_000);
  expect(await reader.refreshNow()).toBe("unavailable");
});
