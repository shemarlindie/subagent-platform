import type {
  BudgetChange,
  Start,
  Task,
} from "../../../../shared/tasks/model.ts";
import { RunError } from "../../providers/run-error.ts";
import type { Provider } from "../../providers/types.ts";

type Budget = Start["budget"];

/**
 * Rejects a missing provider or a budget it can't enforce once `change`
 * applies, and returns the provider otherwise.
 */
export function validateBudgets(
  provider: Provider | undefined,
  task: { budget: Budget },
  change?: BudgetChange,
) {
  if (!provider) throw new Error("Provider is not enabled");
  const budget = { ...task.budget, ...change };

  if (budget.max_cost_usd !== null && !provider.capabilities.cost_budget) {
    throw new Error(
      "Provider does not support cost budgets; explicitly set max_cost_usd to null to run without a cost limit",
    );
  }

  if (budget.max_tokens && !provider.capabilities.token_budget) {
    throw new Error("Provider does not support token budgets");
  }

  return provider;
}

/** Stop a new turn before dispatch if earlier turns already spent the budget. */
export function checkCostBudget(task: Task) {
  if (
    task.budget.max_cost_usd !== null &&
    (task.cost_usd ?? 0) >= task.budget.max_cost_usd
  ) {
    throw new RunError("cost_budget_exhausted");
  }
}
