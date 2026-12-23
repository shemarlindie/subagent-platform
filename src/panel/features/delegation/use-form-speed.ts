import { useEffect } from "react";
import { useWatch, type UseFormReturn } from "react-hook-form";

import {
  speedChoices,
  STANDARD_SPEED,
} from "../../../core/shared/providers/speed.ts";
import type { SpeedChoice } from "../../../core/shared/providers/types.ts";
import type { DelegateValues } from "./delegate-values.ts";

export type FormSpeed = ReturnType<typeof useFormSpeed>;

type OfferedSpeeds = {
  /** Faster than Standard. */
  speeds?: SpeedChoice[] | undefined;
  /** What a task that picks none starts at. */
  speed?: string | undefined;
};

/**
 * The speeds the form's model offers and the one the task starts at. Both stay
 * empty when Standard is the only one, and while the model's speeds load.
 * Switching to a model without the picked speed returns it to the default.
 */
export function useFormSpeed(
  {
    control,
    setValue,
  }: Pick<UseFormReturn<DelegateValues>, "control" | "setValue">,
  { speeds = [], speed }: OfferedSpeeds,
  loading: boolean,
) {
  const picked = useWatch({ control, name: "speed" });
  const offered = [STANDARD_SPEED, ...speeds.map(({ id }) => id)];
  const reset = !loading && picked !== "default" && !offered.includes(picked);

  useEffect(() => {
    if (reset) setValue("speed", "default");
  }, [reset, setValue]);

  const choices = loading ? [] : speedChoices(speeds);
  const id = reset || picked === "default" ? speed : picked;

  return { choices, current: choices.find((choice) => choice.id === id) };
}
