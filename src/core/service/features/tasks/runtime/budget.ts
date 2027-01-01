import type { Task } from "../../../../shared/tasks/model.ts";
import { RunError } from "../../providers/run-error.ts";
import type { Provider } from "../../providers/types.ts";

/** Rejects a budget the provider can't enforce. */
export function validateBudgets(
  provider: Provider,
  task: Pick<Task, "budget">,
) {
  if (task.budget.max_cost_usd !== null && !provider.capabilities.cost_budget) {
    throw new Error(
      "Provider does not support cost budgets; explicitly set max_cost_usd to null to run without a cost limit",
    );
  }

  if (task.budget.max_tokens && !provider.capabilities.token_budget) {
    throw new Error("Provider does not support token budgets");
  }
}

/** Whether earlier turns already spent the budget. */
export const costLimitReached = ({ budget, cost_usd }: Task) =>
  budget.max_cost_usd !== null && (cost_usd ?? 0) >= budget.max_cost_usd;

/** Stop a new turn before dispatch if earlier turns already spent the budget. */
export function checkCostBudget(task: Task) {
  if (costLimitReached(task)) throw new RunError("cost_budget_exhausted");
}
