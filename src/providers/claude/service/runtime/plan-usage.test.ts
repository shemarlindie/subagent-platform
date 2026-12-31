import assert from "node:assert/strict";

import type {
  query,
  SDKControlGetUsageResponse,
  SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { afterEach, expect, test, vi } from "vitest";

import { readyClaudeCli } from "../../../../../tests/support/claude-cli.ts";
import { context, reply } from "./claude-test-harness.ts";
import {
  claudePlanUsage,
  ClaudePlanUsage,
  PLAN_USAGE_INTERVAL_MS,
} from "./plan-usage.ts";
import { ClaudeAgentProvider } from "./provider.ts";

const usage = (fiveHour: number) =>
  ({
    subscription_type: "pro",
    rate_limits_available: true,
    rate_limits: {
      five_hour: {
        utilization: fiveHour,
        resets_at: "2026-11-21T15:40:00.000Z",
      },
      seven_day: { utilization: 18, resets_at: null },
      seven_day_opus: { utilization: 31, resets_at: null },
      model_scoped: [
        { display_name: "Fable", utilization: 7, resets_at: null },
      ],
    },
  }) as unknown as SDKControlGetUsageResponse;

/** A launch whose sessions, signed in as `email`, answer usage calls with `answer`. */
function usageLaunch(
  answer: () => Promise<SDKControlGetUsageResponse>,
  email = () => "a@example.com",
) {
  const calls = vi.fn(answer);

  const launch = () => ({
    initializationResult: async () => ({ account: { email: email() } }),
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: calls,
    close: () => {},
  });

  return { launch: launch as unknown as typeof query, calls };
}

afterEach(() => {
  vi.useRealTimers();
});

test("plan usage lists each window as a fraction, preferring per-model rows", () => {
  assert.deepEqual(claudePlanUsage(usage(42), 5), {
    provider: "claude",
    plan: "pro",
    windows: [
      {
        id: "five_hour",
        label: "5-hour window",
        utilization: 0.42,
        resetsAt: Date.parse("2026-11-21T15:40:00.000Z") / 1000,
      },
      { id: "seven_day", label: "7-day window", utilization: 0.18 },
      { id: "seven_day_fable", label: "7-day Fable window", utilization: 0.07 },
    ],
    read_at: 5,
  });

  assert.equal(
    claudePlanUsage({
      ...usage(42),
      rate_limits_available: false,
      rate_limits: null,
    }),
    null,
  );
});

test("reads run one at a time, wait for the interval and keep only the same account's value on failure", async () => {
  vi.useFakeTimers();
  let fail = false;
  let percent = 10;
  let email = "a@example.com";

  const { launch, calls } = usageLaunch(
    async () => {
      if (fail) throw new Error("usage endpoint failed");

      return usage(percent);
    },
    () => email,
  );

  const reader = new ClaudePlanUsage(launch, readyClaudeCli);
  const watcher = vi.fn();

  // Nothing shows a read without a watcher.
  reader.refresh();
  await vi.advanceTimersByTimeAsync(0);
  assert.equal(calls.mock.calls.length, 0);

  reader.watch(watcher);
  assert.equal(reader.current(), undefined);
  // A user's request starts the first read, which others share.
  const first = Promise.all([reader.refreshNow(), reader.refreshNow()]);
  // Requests while it runs are served by one later read.
  reader.refresh();
  reader.refresh();
  await first;
  assert.equal(calls.mock.calls.length, 1);
  assert.equal(reader.current()?.windows[0]?.utilization, 0.1);

  percent = 60;
  await vi.advanceTimersByTimeAsync(PLAN_USAGE_INTERVAL_MS - 1);
  assert.equal(calls.mock.calls.length, 1);
  await vi.advanceTimersByTimeAsync(1);
  assert.equal(calls.mock.calls.length, 2);
  assert.equal(reader.current()?.windows[0]?.utilization, 0.6);
  assert.equal(watcher.mock.calls.length, 2);

  // Only the meter takes a session's event, whose account may be a previous one.
  reader.fromMessage({
    type: "rate_limit_event",
    rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.9 } } },
  } as unknown as SDKMessage);

  assert.equal(reader.current()?.windows[0]?.utilization, 0.9);

  expect(await reader.refreshNow()).toMatchObject({
    windows: [{ utilization: 0.6 }, {}, {}],
  });

  fail = true;
  reader.refresh();
  await vi.advanceTimersByTimeAsync(PLAN_USAGE_INTERVAL_MS);
  assert.equal(calls.mock.calls.length, 3);
  assert.equal(reader.current()?.windows[0]?.utilization, 0.6);
  assert.equal(reader.current()?.stale, true);

  email = "b@example.com";
  await vi.advanceTimersByTimeAsync(PLAN_USAGE_INTERVAL_MS);
  assert.equal(await reader.refreshNow(), "unavailable");
});

test("a turn's end reads plan usage for watchers", async () => {
  const { c } = await context();
  const { launch: usageSession, calls } = usageLaunch(async () => usage(42));
  let turns = 0;

  const launch = (args: Parameters<typeof query>[0]) => {
    // Reading sessions aren't saved; the turn's is.
    if (args.options?.persistSession === false) return usageSession(args);
    turns++;

    return Object.assign(
      (async function* () {
        yield {
          type: "result",
          subtype: "success",
          result: reply,
          total_cost_usd: 0,
          usage: {},
        };
      })(),
      { close: () => {} },
    );
  };

  const provider = new ClaudeAgentProvider(
    launch as unknown as typeof query,
    readyClaudeCli,
  );

  const watcher = vi.fn();
  provider.planUsage.watch(watcher);

  await provider.run(c, "Review");
  await vi.waitFor(() => assert.equal(watcher.mock.calls.length, 1));

  assert.equal(turns, 1);
  assert.equal(calls.mock.calls.length, 1);
  assert.equal(provider.planUsage.current()?.windows[0]?.utilization, 0.42);
});
