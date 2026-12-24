import type { z } from "zod";

import { STANDARD_SPEED } from "../../../../core/shared/providers/speed.ts";
import type { SpeedChoice } from "../../../../core/shared/providers/types.ts";
import type { integrationConfig } from "./integrations.ts";
import type { readRequirements } from "./managed-policy.ts";

type ManagedRequirements = Awaited<ReturnType<typeof readRequirements>>;

/** Codex settings call this tier `fast`, while its API and catalog use `priority`. */
const FAST_TIER = "priority";

/** The speed a service tier runs at. Flex is slower than Standard, so it isn't a speed. */
export function tierSpeed(tier: string | null | undefined) {
  if (!tier || tier === "default" || tier === "flex") return STANDARD_SPEED;

  return tier === FAST_TIER ? "fast" : tier;
}

/** The service tier Codex runs a speed at. */
export function speedTier(speed: string) {
  if (speed === STANDARD_SPEED) return "default";

  return speed === "fast" ? FAST_TIER : speed;
}

/**
 * The tier a thread opens with: the task's own, then a managed default. Left
 * out, a new thread follows the user's settings and a saved one keeps its tier.
 */
export const requestedTier = (
  speed: string | undefined,
  managed: ManagedRequirements,
) =>
  speed
    ? speedTier(speed)
    : (managed?.models?.newThread?.serviceTier ?? undefined);

/** Feature switches, from the user's settings or managed policy. */
export type Features =
  | z.infer<typeof integrationConfig>["features"]
  | Record<string, boolean | undefined>;

/**
 * The speeds a model's catalog entry offers. The catalog keeps the tiers that
 * the user's settings or managed policy turn off, and Codex drops them without
 * an error when a thread starts.
 */
export function catalogSpeeds(
  tiers: SpeedChoice[],
  sources: Features[],
): SpeedChoice[] {
  const off = (feature: "fast_mode" | "ultrafast_mode") =>
    sources.some((features) => features?.[feature] === false);

  return tiers
    .map((tier) => ({ ...tier, id: tierSpeed(tier.id) }))
    .filter(
      ({ id }) =>
        id !== STANDARD_SPEED &&
        !off(id === "ultrafast" ? "ultrafast_mode" : "fast_mode"),
    );
}
