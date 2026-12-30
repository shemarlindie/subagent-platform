import { memo } from "react";
import {
  Controller,
  useFormState,
  useWatch,
  type UseFormReturn,
} from "react-hook-form";

import type { DialogReadStatus, Worker } from "../../../app/state/types.ts";
import { AsyncControl } from "../../../shared/forms/async-control.tsx";
import { FormSwitch } from "../../../shared/forms/form-switch.tsx";
import { costNote, validateCost, validateCostMode } from "../budget-limits.ts";
import { fieldState } from "../delegate-reads.ts";
import type { DelegateValues } from "../delegate-values.ts";

interface BudgetFieldsProps {
  form: UseFormReturn<DelegateValues>;
  provider?: Worker;
  settings: DialogReadStatus;
  workers: DialogReadStatus;
}

export const BudgetFields = memo(function BudgetFields({
  form: { register, control },
  provider,
  settings,
  workers,
}: BudgetFieldsProps) {
  const { errors } = useFormState({ control, name: ["costMode", "cost"] });
  const [mode, cost] = useWatch({ control, name: ["costMode", "cost"] });
  const { disabled } = fieldState(settings, workers);
  const settingsLoading = settings === "loading";
  const limited = mode === "limited";
  const describedBy = "cost-note budget-error";
  const error = errors.costMode?.message ?? errors.cost?.message;

  return (
    <div className="task-budget-fields">
      <div className="setting-row setting-row-inline">
        <span id="cost-mode-label" className="setting-label">
          Cost limit
        </span>
        <div className="setting-control">
          <span className="setting-amount" data-off={!limited || undefined}>
            <AsyncControl
              loading={settingsLoading && cost === "" && mode !== "none"}
              label="Loading cost limit"
            >
              <input
                id="cost"
                type="number"
                inputMode="decimal"
                min="0.01"
                step="any"
                disabled={!limited || disabled}
                required={limited}
                aria-label="Cost limit (USD)"
                aria-describedby={describedBy}
                {...register("cost", {
                  valueAsNumber: true,
                  validate: (value) => validateCost(mode, value),
                })}
              />
            </AsyncControl>
            <span className="setting-unit">USD</span>
          </span>
          <Controller
            control={control}
            name="costMode"
            rules={{ validate: (value) => validateCostMode(value, provider) }}
            render={({ field }) => (
              <FormSwitch
                id="cost-mode"
                labelId="cost-mode-label"
                checked={limited}
                onCheckedChange={(checked) =>
                  field.onChange(checked ? "limited" : "none")
                }
                onBlur={field.onBlur}
                describedBy={describedBy}
                disabled={disabled}
                loading={settingsLoading && !field.value}
              />
            )}
          />
        </div>
      </div>
      <p id="cost-note" className="help">
        {!error && costNote(provider, workers === "ready", mode)}
      </p>
      <div id="budget-error" className="form-error" role="alert">
        {error}
      </div>
    </div>
  );
});
