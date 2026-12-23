import * as z from "zod";

import type { Task } from "../tasks/model.ts";
import { titleCase } from "../text.ts";
import { optionsForProvider } from "./options.ts";
import type { SpeedReport } from "./session-reports.ts";
import type { SpeedChoice } from "./types.ts";

/** The speed every model runs at, which catalogs leave out of `speeds`. */
export const STANDARD_SPEED = "standard";

/** A speed's ID. `default` inherits the next default. */
export const speedSchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_-]{0,39}$/, "Use a speed ID such as fast");

const STANDARD: SpeedChoice = {
  id: STANDARD_SPEED,
  name: "Standard",
  description: "Normal speed and cost",
};

/**
 * Standard and the speeds faster than it, or nothing when it's the only one. A
 * selected speed stays listed once withdrawn, so it can be turned off.
 */
export function speedChoices(
  faster: SpeedChoice[] = [],
  selected = STANDARD_SPEED,
) {
  const choices = [STANDARD, ...faster];

  if (!choices.some(({ id }) => id === selected)) {
    choices.push({
      id: selected,
      name: titleCase(selected),
      description: "May no longer be available",
    });
  }

  return choices.length > 1 ? choices : [];
}

/** The latest speed a task's session reported. */
export const reportedSpeed = ({
  provider,
  provider_options: options,
}: Pick<Task, "provider" | "provider_options">) =>
  optionsForProvider<{ speed?: SpeedReport }>(options, provider).speed;
