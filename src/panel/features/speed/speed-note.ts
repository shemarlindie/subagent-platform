import type { SpeedChoice } from "../../../core/shared/providers/types.ts";
import { withFinalPeriod } from "../../../core/shared/text.ts";

/** What a speed gains and costs, such as "Fast offers 2x speed." */
export const speedNote = ({ name, description }: SpeedChoice) =>
  withFinalPeriod(
    `${name} offers ${description.charAt(0).toLowerCase()}${description.slice(1)}`,
  );
