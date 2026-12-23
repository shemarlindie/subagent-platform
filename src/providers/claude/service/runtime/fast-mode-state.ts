import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

import { recordTurnSpeed } from "../../../../core/service/features/providers/speed-report.ts";
import type { RunContext } from "../../../../core/service/features/providers/types.ts";
import {
  reportedSpeed,
  STANDARD_SPEED,
} from "../../../../core/shared/providers/speed.ts";
import { FAST_SPEED } from "../configuration/fast-mode.ts";

/**
 * Records the speed a session starts with, then whether each response ran at it.
 * Fast mode stays on while a rate limit or missing usage credits make requests
 * run at Standard, which counts as a pause.
 */
export function recordFastMode(c: RunContext, m: SDKMessage) {
  if (m.type === "assistant") {
    // Subagents can run models without fast mode.
    if (m.parent_tool_use_id || reportedSpeed(c.task)?.speed !== FAST_SPEED) {
      return;
    }

    const { speed } = m.message.usage;
    if (!speed) return;

    recordTurnSpeed(c, {
      speed: FAST_SPEED,
      ...(speed === "standard" && { paused: true }),
    });
  } else if (m.type === "system" && m.subtype === "init" && m.fast_mode_state) {
    recordTurnSpeed(c, {
      speed: m.fast_mode_state === "off" ? STANDARD_SPEED : FAST_SPEED,
      ...(m.fast_mode_state === "cooldown" && { paused: true }),
    });
  }
}
