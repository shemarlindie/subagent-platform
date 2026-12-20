import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, test, vi } from "vitest";

import * as processInfo from "../../src/core/service/platform/service/process-info.ts";
import { testDirectory } from "./helpers.ts";
import { stopService } from "./service.ts";

afterEach(() => {
  vi.useRealTimers();
});

test("waits for forced termination before returning control to cleanup", async (t) => {
  const data = await testDirectory(t, "stop-service-");
  await writeFile(join(data, "service.pid"), "12345");
  let forced = false;
  let exited = false;

  vi.spyOn(processInfo, "isProcessRunning").mockImplementation(() => !exited);

  vi.spyOn(process, "kill").mockImplementation((_pid, signal) => {
    if (signal === "SIGKILL") forced = true;

    return true;
  });

  vi.useFakeTimers();
  let settled = false;

  const stopped = stopService({ data }).then(() => {
    settled = true;
  });

  // The PID file read uses real I/O before the shutdown timers begin.
  await vi.waitFor(() =>
    expect(process.kill).toHaveBeenCalledWith(12345, "SIGTERM"),
  );

  await vi.advanceTimersByTimeAsync(5_000);
  expect(forced).toBe(true);
  expect(settled).toBe(false);

  exited = true;
  await vi.advanceTimersByTimeAsync(20);
  await stopped;
  expect(settled).toBe(true);
});
