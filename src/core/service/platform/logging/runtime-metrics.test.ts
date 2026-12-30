import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";

import { expect, test, vi } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { captureServiceLog } from "../../../../../tests/support/logs.ts";
import * as logging from "./logger.ts";
import { startRuntimeMetrics } from "./runtime-metrics.ts";

test("samples bounded resource metrics and stops sampling on cleanup", async (t) => {
  const directory = await testDirectory(t, "runtime-metrics-");
  const { logPath } = captureServiceLog(directory);
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const activeTasks = vi.fn(() => 2);
  const stop = startRuntimeMetrics(activeTasks);

  t.onTestFinished(() => {
    stop();
    vi.useRealTimers();
  });

  vi.advanceTimersByTime(60_000);
  await logging.flushLogs();
  const text = await readFile(logPath, "utf8");
  const record: Record<string, unknown> = JSON.parse(text);

  for (const field of [
    "rss_bytes",
    "heap_used_bytes",
    "external_bytes",
    "event_loop_utilization",
    "event_loop_p99_ms",
    "event_loop_max_ms",
    "cpu_user_ms",
    "cpu_system_ms",
    "interval_ms",
  ]) {
    expect(record[field]).toEqual(expect.any(Number));
    expect(record[field]).toBeGreaterThanOrEqual(0);
  }

  expect(record.event_loop_utilization).toBeLessThanOrEqual(1);
  expect(activeTasks).toHaveBeenCalledTimes(1);
  stop();
  vi.advanceTimersByTime(120_000);
  await logging.flushLogs();
  expect(activeTasks).toHaveBeenCalledTimes(1);
  expect(await readFile(logPath, "utf8")).toBe(text);
});

test("resource intervals follow the monotonic sample clock when sampling is delayed", (t) => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  let clock = 100;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  const log = vi.spyOn(logging, "logEvent").mockImplementation(() => {});
  const stop = startRuntimeMetrics(() => 0);

  t.onTestFinished(() => {
    stop();
    vi.useRealTimers();
  });

  clock += 60_000;
  vi.advanceTimersByTime(60_000);
  clock += 95_000;
  vi.advanceTimersByTime(60_000);

  expect(log.mock.calls.map(([, , fields]) => fields?.interval_ms)).toEqual([
    60_000, 95_000,
  ]);
});
