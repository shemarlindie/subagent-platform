import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { onTestFinished } from "vitest";

import { readLogRecords } from "../../../../../../tests/support/logs.ts";
import { configureTimingLog, flushTimingLog } from "./timing.ts";

/** Sends timing records to a temporary file for the rest of the test. */
export async function captureTiming() {
  const directory = await mkdtemp(join(tmpdir(), "task-timing-"));
  const path = join(directory, "timing.jsonl");
  configureTimingLog(path);

  onTestFinished(async () => {
    await flushTimingLog();
    configureTimingLog(undefined);
    await rm(directory, { recursive: true, force: true });
  });

  return {
    path,
    /** The records written so far, optionally of one phase. */
    async records(phase?: string) {
      await flushTimingLog();

      // Timing creates its file only on the first write.
      const records = await readLogRecords(path).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return [];
          throw error;
        },
      );

      return records.filter(
        (record) => phase === undefined || record.phase === phase,
      );
    },
  };
}
