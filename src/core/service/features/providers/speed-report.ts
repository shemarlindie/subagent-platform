import type { SpeedReport } from "../../../shared/providers/session-reports.ts";
import { reportedSpeed } from "../../../shared/providers/speed.ts";
import { logEvent } from "../../platform/logging/logger.ts";
import type { RunContext } from "./types.ts";

/** Stores the speed a session reports when it changes. */
export function recordSpeed(
  { task, sessionOption }: Pick<RunContext, "task" | "sessionOption">,
  { speed, paused }: SpeedReport,
) {
  const before = reportedSpeed(task);
  if (before?.speed === speed && before.paused === paused) return;

  sessionOption("speed", { speed, ...(paused && { paused }) });
  logEvent("info", "provider.speed", { requested: task.speed, speed, paused });
}
