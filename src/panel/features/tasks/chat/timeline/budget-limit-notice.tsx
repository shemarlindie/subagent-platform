import { useState } from "react";

import {
  useController,
  useSnapshot,
} from "../../../../app/state/controller-context.tsx";
import type { Task } from "../../../../app/state/types.ts";
import { Button } from "../../../../shared/components/button/button.tsx";
import { Notice } from "../../../../shared/components/notice/notice.tsx";
import { FormFieldError } from "../../../../shared/forms/form-field-error.tsx";
import { FormSwitch } from "../../../../shared/forms/form-switch.tsx";
import { budgetNotice, costLimitError } from "../budget-limit.ts";
import type { SpentBudget } from "../chat-model.ts";

type BudgetLimitNoticeProps = {
  task: Task;
  spent: SpentBudget;
  onApplied: () => void;
};

export function BudgetLimitNotice({
  task,
  spent,
  onApplied,
}: BudgetLimitNoticeProps) {
  const { taskActions } = useController();
  const busy = useSnapshot((state) => state.busy);
  const { title, detail, usage } = budgetNotice(spent);
  const [text, setText] = useState(String(spent.allowed));
  const [enabled, setEnabled] = useState(true);
  const [applyError, setApplyError] = useState<string>();
  const amount = enabled ? Number(text) : null;
  const error = costLimitError(spent, amount);
  const validation = text && amount !== spent.allowed ? error : undefined;

  const changeAmount = (value: string) => {
    setApplyError(undefined);
    setText(value);
  };

  const toggleLimit = (checked: boolean) => {
    setApplyError(undefined);
    setEnabled(checked);
  };

  const apply = async () => {
    const failure = await taskActions.applyCostLimit(task, amount);
    if (failure) setApplyError(failure);
    else onApplied();
  };

  return (
    <Notice
      data-chat-item={`budget-limit-${task.id}`}
      tone="warning"
      icon="alert-triangle"
      heading={<span role="status">{title}</span>}
      message={detail}
      metadata={usage}
    >
      <div
        className="chat-budget-field"
        role="group"
        aria-label="Raise cost limit"
      >
        <div className="chat-budget-controls">
          <div
            className="chat-budget-limit-input"
            data-disabled={enabled ? undefined : ""}
            data-invalid={validation ? "" : undefined}
          >
            <span aria-hidden="true">$</span>
            <input
              type="number"
              min={spent.allowed}
              step="any"
              aria-label="Cost limit"
              aria-invalid={validation ? true : undefined}
              aria-describedby={
                validation ? "chat-budget-cost-help" : undefined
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
            disabled={busy || !!error}
            onClick={() => void apply()}
          >
            Apply
          </Button>
        </div>
        <FormFieldError
          className="chat-budget-error"
          id="chat-budget-cost-help"
          message={applyError ?? validation}
        />
      </div>
    </Notice>
  );
}
