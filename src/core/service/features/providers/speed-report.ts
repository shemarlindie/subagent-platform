import {
  reportedSpeed,
  STANDARD_SPEED,
} from "../../../shared/providers/speed.ts";
import { logEvent } from "../../platform/logging/logger.ts";
import type { RunContext } from "./types.ts";

/** Stores the speed a session reports when it changes. */
export function recordSpeed(
  { task, sessionOption }: Pick<RunContext, "task" | "sessionOption">,
  reported: string,
  slowed = false,
) {
  // A faster speed the task asked for stays on, paused, while it runs at Standard.
  const speed = (reported === STANDARD_SPEED && task.speed) || reported;
  const paused = slowed || speed !== reported;
  const before = reportedSpeed(task);
  if (before?.speed === speed && !!before.paused === paused) return;

  sessionOption("speed", { speed, ...(paused && { paused }) });
  logEvent("info", "provider.speed", { requested: task.speed, speed, paused });
}
