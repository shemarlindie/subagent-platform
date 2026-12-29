import { parseArgs } from "node:util";

import { recordCrash } from "../logging/crash-log.ts";
import { flushLogs, logError, logEvent } from "../logging/logger.ts";
import { handleExistingService } from "./existing-service.ts";
import { ExistingServiceError } from "./lease.ts";
import { PortInUseError } from "./port.ts";
import { serve, type ServeOptions } from "./serve.ts";
import { writeStartupOutput } from "./startup-output.ts";

export async function runServiceCli(options: Omit<ServeOptions, "network">) {
  process.on("uncaughtExceptionMonitor", recordCrash);
  const { values } = parseArgs({ options: { host: { type: "boolean" } } });

  try {
    await startService({ ...options, network: values.host });
  } catch (error) {
    logError("service.start_failed", error);
    await flushLogs();
    throw error;
  }
}

/** Report expected startup conflicts without a stack trace. */
export async function startService(options: ServeOptions) {
  try {
    await startOrRetry(options);
  } catch (error) {
    if (error instanceof PortInUseError) {
      logEvent("error", "service.port_in_use", { port: error.port });
      await flushLogs();
      writeStartupOutput([{ type: "message", text: error.message }]);
    } else if (error instanceof ExistingServiceError) {
      writeStartupOutput([
        {
          type: "message",
          text: "Another live service now owns the data directory.",
        },
        {
          type: "fields",
          fields: [
            { label: "PID", value: String(error.pid) },
            { label: "Lock file", value: error.lockFile },
          ],
        },
      ]);
    } else {
      throw error;
    }

    process.exitCode = 1;
  }
}

/** Offer to stop a verified owner once. Another process may win the retry. */
async function startOrRetry(options: ServeOptions) {
  try {
    await serve(options);
  } catch (error) {
    if (!(error instanceof ExistingServiceError)) throw error;
    if (!(await handleExistingService(error))) return;

    process.stderr.write("\n");
    await serve(options);
  }
}
