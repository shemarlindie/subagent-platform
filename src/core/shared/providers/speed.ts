import * as z from "zod";

import type { Task } from "../tasks/model.ts";
import { titleCase } from "../text.ts";
import { optionsForProvider } from "./options.ts";
import type { SpeedReport } from "./session-reports.ts";
import type { ModelChoice, SpeedChoice } from "./types.ts";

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

/** List Standard, faster speeds and any withdrawn speeds still in use. */
export function allSpeeds(faster: SpeedChoice[], inUse: string[]) {
  const choices = [STANDARD, ...faster];

  for (const speed of inUse) {
    if (choices.some(({ id }) => id === speed)) continue;

    choices.push({
      id: speed,
      name: titleCase(speed),
      description: "May no longer be available",
    });
  }

  return choices;
}

/** Task menus need at least two speeds. Settings also offer inheritance. */
export function speedChoices(faster: SpeedChoice[] = [], ...inUse: string[]) {
  const choices = allSpeeds(faster, inUse);

  return choices.length > 1 ? choices : [];
}

/** Whether a model runs at a speed. Every model runs at Standard. */
export const offersSpeed = ({ speeds }: ModelChoice, speed: string) =>
  speed === STANDARD_SPEED || !!speeds?.some(({ id }) => id === speed);

/** The latest speed a task's session reported. */
export const reportedSpeed = ({
  provider,
  provider_options: options,
}: Pick<Task, "provider" | "provider_options">) =>
  optionsForProvider<{ speed?: SpeedReport }>(options, provider).speed;
