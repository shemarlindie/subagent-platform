import * as z from "zod";

import type { Task } from "../tasks/model.ts";
import { optionsForProvider } from "./options.ts";
import { catalogEntry } from "./policy.ts";
import type { SpeedReport } from "./session-reports.ts";
import type { ModelChoice, SpeedChoice } from "./types.ts";

/** The speed every model runs at, which catalogs leave out of `speeds`. */
export const STANDARD_SPEED = "standard";

/** A speed's ID. `default` inherits the next default. */
export const speedSchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_-]{0,39}$/, "Use a speed ID such as fast");

/** The speeds faster than Standard that a model offers, or none when it's unknown. */
export const modelSpeeds = (
  models: readonly ModelChoice[],
  model: string | undefined,
): SpeedChoice[] => catalogEntry(models, model || "default")?.speeds ?? [];

const STANDARD: SpeedChoice = {
  id: STANDARD_SPEED,
  name: "Standard",
  description: "Normal speed and cost",
};

/** Standard and the speeds faster than it, or nothing when it's the only one. */
export const speedChoices = (faster: SpeedChoice[]) =>
  faster.length ? [STANDARD, ...faster] : [];

/** Every speed faster than Standard that an account's models offer. */
export function accountSpeeds(models: readonly ModelChoice[]) {
  const speeds = new Map<string, SpeedChoice>();

  for (const speed of models.flatMap((model) => model.speeds ?? [])) {
    if (!speeds.has(speed.id)) speeds.set(speed.id, speed);
  }

  return [...speeds.values()];
}

/** The latest speed a task's session reported. */
export const reportedSpeed = ({
  provider,
  provider_options: options,
}: Pick<Task, "provider" | "provider_options">) =>
  optionsForProvider<{ speed?: SpeedReport }>(options, provider).speed;
