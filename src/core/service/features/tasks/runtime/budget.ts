import type { Task } from "../../../../shared/tasks/model.ts";
import { providerUnavailable } from "../../providers/registration.ts";
import { RunError } from "../../providers/run-error.ts";
import type { Provider } from "../../providers/types.ts";

/**
 * Rejects a missing provider or a budget it can't enforce, and returns the
 * provider otherwise.
 */
export function validateBudgets(
  provider: Provider | undefined,
  task: Pick<Task, "provider" | "budget">,
) {
  if (!provider) throw new Error(providerUnavailable(task.provider));

  if (task.budget.max_cost_usd !== null && !provider.capabilities.cost_budget) {
    throw new Error(
      "Provider does not support cost budgets; explicitly set max_cost_usd to null to run without a cost limit",
    );
  }

  if (task.budget.max_tokens && !provider.capabilities.token_budget) {
    throw new Error("Provider does not support token budgets");
  }

  return provider;
}

/** Whether earlier turns already spent the budget. */
export const costLimitReached = ({ budget, cost_usd }: Task) =>
  budget.max_cost_usd !== null && (cost_usd ?? 0) >= budget.max_cost_usd;

/** Stop a new turn before dispatch if earlier turns already spent the budget. */
export function checkCostBudget(task: Task) {
  if (costLimitReached(task)) throw new RunError("cost_budget_exhausted");
}
