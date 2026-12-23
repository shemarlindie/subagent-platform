import * as z from "zod";

import type { Task } from "../tasks/model.ts";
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

/** Standard and the speeds faster than it, or nothing when it's the only one. */
export const speedChoices = (faster: SpeedChoice[] = []) =>
  faster.length ? [STANDARD, ...faster] : [];

/** The latest speed a task's session reported. */
export const reportedSpeed = ({
  provider,
  provider_options: options,
}: Pick<Task, "provider" | "provider_options">) =>
  optionsForProvider<{ speed?: SpeedReport }>(options, provider).speed;
