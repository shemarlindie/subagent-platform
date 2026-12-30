import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { onTestFinished } from "vitest";

import {
  configureLogging,
  flushLogs,
} from "../../src/core/service/platform/logging/logger.ts";

/** Read flushed JSON lines, leaving missing-file handling to the caller. */
export async function readLogRecords(
  path: string,
): Promise<Record<string, unknown>[]> {
  return (await readFile(path, "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/** Capture the in-process service log for the rest of this test. */
export function captureServiceLog(directory: string) {
  const logPath = join(directory, "service.jsonl");
  configureLogging(logPath);

  onTestFinished(async () => {
    await flushLogs();
    configureLogging(undefined);
  });

  return {
    logPath,
    async records() {
      await flushLogs();

      return readLogRecords(logPath);
    },
  };
}
