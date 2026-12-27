import { useState } from "react";

import type { BudgetRaise } from "../../../../core/shared/tasks/model.ts";
import { useSnapshot } from "../../../app/state/controller-context.tsx";
import { Button } from "../../../shared/components/button/button.tsx";
import { FormFieldError } from "../../../shared/forms/form-field-error.tsx";
import { FormSwitch } from "../../../shared/forms/form-switch.tsx";
import { higherCostHint } from "./budget-limit.ts";

type BudgetRaiseFieldsProps = {
  current: number;
  onApply: (value: BudgetRaise) => Promise<string | undefined>;
};

/** Keep the amount while the limit is switched off, until the user applies the change. */
export function BudgetRaiseFields({
  current,
  onApply,
}: BudgetRaiseFieldsProps) {
  const busy = useSnapshot((state) => state.busy);
  const [text, setText] = useState(String(current));
  const [enabled, setEnabled] = useState(true);
  const [applyError, setApplyError] = useState<string>();
  const amount = Number(text);
  const belowCurrent = enabled && text !== "" && amount < current;
  const canApply = !enabled || (Number.isFinite(amount) && amount > current);

  const validationHelp = belowCurrent ? higherCostHint(current) : undefined;

  const changeAmount = (value: string) => {
    setApplyError(undefined);
    setText(value);
  };

  const toggleLimit = (checked: boolean) => {
    setApplyError(undefined);
    setEnabled(checked);
  };

  const apply = async () => {
    const error = await onApply({ max_cost_usd: enabled ? amount : null });
    setApplyError(error);
  };

  return (
    <div
      className="chat-budget-field"
      role="group"
      aria-label="Raise cost limit"
    >
      <div className="chat-budget-controls">
        <div
          className="chat-budget-limit-input"
          data-disabled={enabled ? undefined : ""}
          data-invalid={belowCurrent ? "" : undefined}
        >
          <span aria-hidden="true">$</span>
          <input
            type="number"
            min={current}
            step="any"
            aria-label="Cost limit"
            aria-invalid={belowCurrent || undefined}
            aria-describedby={
              validationHelp ? "chat-budget-cost-help" : undefined
            }
            placeholder="New limit"
            disabled={!enabled || busy}
            value={text}
            onChange={(event) => changeAmount(event.target.value)}
          />
        </div>
        <span className="chat-budget-switch-control">
          <FormSwitch
            label={enabled ? "Enabled" : "Disabled"}
            ariaLabel="Cost limit"
            checked={enabled}
            disabled={busy}
            onCheckedChange={toggleLimit}
          />
        </span>
        <Button
          variant="primary"
          className="chat-budget-apply"
          disabled={!canApply || busy}
          onClick={() => void apply()}
        >
          Apply
        </Button>
      </div>
      <FormFieldError
        className="chat-budget-error"
        id={validationHelp ? "chat-budget-cost-help" : undefined}
        message={applyError ?? validationHelp}
      />
    </div>
  );
}
