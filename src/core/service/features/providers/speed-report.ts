import type { SpeedReport } from "../../../shared/providers/session-reports.ts";
import { reportedSpeed } from "../../../shared/providers/speed.ts";
import { logEvent } from "../../platform/logging/logger.ts";
import type { RunContext } from "./types.ts";

/** Stores the speed a session reports for the current turn when it changes. */
export function recordTurnSpeed(
  {
    task,
    speed: requested,
    sessionOption,
  }: Pick<RunContext, "task" | "speed" | "sessionOption">,
  { speed, paused }: Omit<SpeedReport, "turn">,
) {
  const before = reportedSpeed(task);
  const { turn } = task;

  if (
    before?.turn === turn &&
    before.speed === speed &&
    before.paused === paused
  ) {
    return;
  }

  sessionOption("speed", { turn, speed, ...(paused && { paused }) });

  logEvent("info", "provider.speed", {
    requested,
    speed,
    paused,
  });
}
