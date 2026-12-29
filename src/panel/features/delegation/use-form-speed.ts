import { useEffect } from "react";
import { useWatch, type UseFormReturn } from "react-hook-form";

import { STANDARD_SPEED } from "../../../core/shared/providers/speed.ts";
import type { SpeedChoice } from "../../../core/shared/providers/types.ts";
import type { DelegateValues } from "./delegate-values.ts";

export type FormSpeed = ReturnType<typeof useFormSpeed>;

type OfferedSpeeds = {
  canValidate?: boolean;
  /** Standard and the faster speeds, or nothing when it's the only one. */
  speeds?: SpeedChoice[] | undefined;
  /** What a task that picks none starts at. */
  speed?: SpeedChoice | undefined;
};

/**
 * The speeds the form's model offers, the one the task starts at, and that one
 * again when it's faster than Standard. All stay empty while the model's speeds
 * load. Switching to a model without the picked speed returns it to the default.
 */
export function useFormSpeed(
  {
    control,
    setValue,
  }: Pick<UseFormReturn<DelegateValues>, "control" | "setValue">,
  offered: OfferedSpeeds,
  loading: boolean,
) {
  const { speeds: choices = [], speed } = loading ? {} : offered;
  const picked = useWatch({ control, name: "speed" });
  const choice = choices.find(({ id }) => id === picked);

  const missing =
    !loading &&
    offered.canValidate &&
    !choice &&
    !["default", STANDARD_SPEED].includes(picked);

  useEffect(() => {
    if (missing) setValue("speed", "default");
  }, [missing, setValue]);

  const current = choice ?? speed;
  const faster = current?.id === STANDARD_SPEED ? undefined : current;

  return { choices, current, faster };
}
