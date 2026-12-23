import { z } from "zod";

import { recordTurnSpeed } from "../../../../core/service/features/providers/speed-report.ts";
import { tierSpeed } from "../configuration/speed.ts";
import type { CodexContext } from "./turn-context.ts";

/** The part of a changed thread's settings that tasks follow. */
export const threadSettings = z.object({
  threadSettings: z.object({ serviceTier: z.string().nullish() }),
});

/** Records the speed Codex reports for the task's thread. */
export const recordSpeed = (
  ctx: CodexContext,
  tier: string | null | undefined,
) => recordTurnSpeed(ctx, { speed: tierSpeed(tier) });
