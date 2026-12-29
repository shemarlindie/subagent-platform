import { useController } from "react-hook-form";

import { withEffortCap } from "../../../../../core/shared/providers/policy.ts";
import { titleCase } from "../../../../../core/shared/text.ts";
import { ChipSelect } from "../../../../shared/components/select/chip-select.tsx";
import type { DelegateValues } from "../../delegate-values.ts";
import { reasoningChipLabel } from "../../setting-labels.ts";

type ReasoningChipProps = {
  /** Effort levels the selected model supports. */
  supported: readonly string[];
  /** The effort a default choice inherits. */
  inherited?: string;
  /** The highest level policy allows, if it limits reasoning. */
  cap?: string;
  loading: boolean;
  disabled: boolean;
};

/**
 * Chooses reasoning the selected model supports. Switching to a
 * model without the chosen level returns it to the default.
 */
export function ReasoningChip({
  supported,
  inherited,
  cap,
  loading,
  disabled,
}: ReasoningChipProps) {
  const { field } = useController<DelegateValues, "reasoning_effort">({
    name: "reasoning_effort",
  });

  return (
    <ChipSelect
      id="new-task-reasoning"
      label="Reasoning"
      value={field.value}
      onValueChange={field.onChange}
      loading={loading}
      disabled={disabled || supported.length === 0}
      tooltip={
        supported.length === 0
          ? "This model has no reasoning options"
          : undefined
      }
      options={[
        {
          value: "default",
          label: inherited ? `Default (${inherited})` : "Default",
          chipLabel: reasoningChipLabel("default", inherited),
        },
        ...withEffortCap(
          supported.map((level) => ({
            value: level,
            label: titleCase(level),
            chipLabel: reasoningChipLabel(level),
          })),
          cap,
        ),
      ]}
    />
  );
}
