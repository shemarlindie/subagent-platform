import type { FastModeState } from "@anthropic-ai/claude-agent-sdk";

import { recordTurnSpeed } from "../../../../core/service/features/providers/speed-report.ts";
import type { RunContext } from "../../../../core/service/features/providers/types.ts";
import { STANDARD_SPEED } from "../../../../core/shared/providers/speed.ts";
import { FAST_SPEED } from "../configuration/fast-mode.ts";

/** Records the speed a session reports. It resumes fast mode itself after a cooldown. */
export function recordFastMode(
  c: RunContext,
  state: FastModeState | undefined,
) {
  if (!state) return;

  recordTurnSpeed(c, {
    speed: state === "off" ? STANDARD_SPEED : FAST_SPEED,
    ...(state === "cooldown" && { paused: true }),
  });
}
