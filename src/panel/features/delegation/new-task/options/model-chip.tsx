import { useController } from "react-hook-form";

import { splitModel } from "../../../../../core/shared/providers/model-provider.ts";
import type { Worker } from "../../../../app/state/types.ts";
import { ChipSelect } from "../../../../shared/components/select/chip-select.tsx";
import { SpeedMark } from "../../../speed/speed-mark.tsx";
import { SpeedRow } from "../../../speed/speed-row.tsx";
import type { DelegateValues } from "../../delegate-values.ts";
import type { FormSpeed } from "../../use-form-speed.ts";
import { modelOption, modelOptions } from "./model-options.ts";

type ModelChipProps = {
  /** Every enabled worker, whose models the menu lists by provider. */
  workers: Worker[];
  /** Display name of the inherited model. */
  inherited?: string;
  /** Why the list is shorter than usual. */
  footer?: string;
  /** The speeds the model offers and the one in effect. */
  speed: FormSpeed;
  loading: boolean;
  disabled: boolean;
};

/** Default inherits the profile’s model. A worker’s Default overrides it. */
export function ModelChip({
  workers,
  inherited,
  footer,
  speed,
  loading,
  disabled,
}: ModelChipProps) {
  const { field: speedField } = useController<DelegateValues, "speed">({
    name: "speed",
  });

  const { field } = useController<DelegateValues, "model">({ name: "model" });
  const { value } = field;

  const options = modelOptions(workers);
  const custom = value && !options.some((option) => option.value === value);

  // A faster speed marks the chip, whose name and tooltip say which.
  const marked = <O extends { value: string; chipLabel: string }>(option: O) =>
    option.value === value && speed.faster
      ? {
          ...option,
          chipLabel: `${option.chipLabel}, ${speed.faster.name} speed`,
          chipContent: (
            <>
              <SpeedMark speed={speed.faster} />
              {option.chipLabel}
            </>
          ),
        }
      : option;

  return (
    <ChipSelect
      stableWhileOpen={options.length > 0}
      id="new-task-model"
      label="Model"
      searchable
      itemsLabel="models"
      value={value}
      onValueChange={field.onChange}
      loading={loading}
      disabled={disabled}
      footer={footer}
      control={
        speed.current && (
          <SpeedRow
            choices={speed.choices}
            value={speed.current.id}
            status={speed.current.name}
            onValueChange={speedField.onChange}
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
