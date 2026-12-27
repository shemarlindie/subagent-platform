import type { BudgetRaise } from "../../../../../core/shared/tasks/model.ts";
import { Notice } from "../../../../shared/components/notice/notice.tsx";
import { budgetNotice } from "../budget-limit.ts";
import { BudgetRaiseFields } from "../budget-raise-fields.tsx";
import type { SpentBudget } from "../chat-model.ts";

type BudgetLimitNoticeProps = {
  taskId: string;
  spent: SpentBudget;
  onApply: (value: BudgetRaise) => Promise<string | undefined>;
};

/** Show the cost limit beside the turn that reached it. */
export function BudgetLimitNotice({
  taskId,
  spent,
  onApply,
}: BudgetLimitNoticeProps) {
  const { title, detail, usage } = budgetNotice(spent);

  return (
    <Notice
      data-chat-item={`budget-limit-${taskId}`}
      tone="warning"
      icon="alert-triangle"
      heading={<span role="status">{title}</span>}
      message={detail}
      metadata={usage}
    >
      <BudgetRaiseFields
        key={spent.allowed}
        current={spent.allowed}
        onApply={onApply}
      />
    </Notice>
  );
}
