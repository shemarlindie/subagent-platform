import { useFormContext } from "react-hook-form";

import { splitModel } from "../../../../../core/shared/providers/model-provider.ts";
import { STANDARD_SPEED } from "../../../../../core/shared/providers/speed.ts";
import type { Worker } from "../../../../app/state/types.ts";
import { ChipSelect } from "../../../../shared/components/select/chip-select.tsx";
import { SpeedMark } from "../../../speed/speed-mark.tsx";
import { SpeedRow } from "../../../speed/speed-row.tsx";
import type { DelegateValues } from "../../delegate-values.ts";
import type { FormSpeed } from "../../use-form-speed.ts";
import { modelOption, modelOptions } from "./model-options.ts";
import { useProfileChoice } from "./use-profile-choice.ts";

type ModelChipProps = {
  /** Every enabled worker, whose models the menu lists by provider. */
  workers: Worker[];
  /** The model Default runs, by name. */
  inherited?: string;
  /** Why the list is shorter than usual. */
  footer?: string;
  /** The speeds the model offers and the one in effect. */
  speed: FormSpeed;
  loading: boolean;
  disabled: boolean;
};

/**
 * Chooses a discovered model from any enabled provider, tagged with that
 * provider, which the task then runs on. The ungrouped Default clears it, while
 * a provider's own Default is a model like any other. Custom model IDs and
 * aliases remain available in the Advanced task dialog.
 */
export function ModelChip({
  workers,
  inherited,
  footer,
  speed,
  loading,
  disabled,
}: ModelChipProps) {
  const { setValue } = useFormContext<DelegateValues>();
  const { field, choose } = useProfileChoice("model");
  const { value } = field;

  const options = modelOptions(workers);
  const custom = value && !options.some((option) => option.value === value);

  // The undo message names the pick as the chip does.
  const pick = (picked: string) =>
    choose(picked, options.find((item) => item.value === picked)?.chipLabel);

  // A faster speed marks the chip, whose name and tooltip say which.
  const marked = <O extends { value: string; chipLabel: string }>(option: O) =>
    option.value === value &&
    speed.current &&
    speed.current.id !== STANDARD_SPEED
      ? {
          ...option,
          chipLabel: `${option.chipLabel}, ${speed.current.name} speed`,
          chipContent: (
            <>
              <SpeedMark speed={speed.current} />
              {option.chipLabel}
            </>
          ),
        }
      : option;

  return (
    <ChipSelect
      id="new-task-model"
      label="Model"
      searchable
      itemsLabel="models"
      value={value}
      onValueChange={pick}
      loading={loading}
      disabled={disabled}
      footer={footer}
      control={
        speed.current && (
          <SpeedRow
            choices={speed.choices}
            value={speed.current.id}
            status={speed.current.name}
            onValueChange={(next) => setValue("speed", next)}
          />
        )
      }
      options={[
        {
          value: "",
          label: inherited ? `Default (${inherited})` : "Default",
          chipLabel: inherited ?? "Default model",
        },
        ...options,
        ...(custom
          ? [modelOption(value, splitModel(value).model, workers)]
          : []),
      ].map(marked)}
    />
  );
}
