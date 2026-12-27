import { budgetRaiseSchema, type Start, type Task } from "./model.ts";

/** A send can repeat the current limit. Keep the original budget intact for rollback. */
export function raisedBudget(budget: Start["budget"], raise: unknown) {
  const { max_cost_usd: next } = budgetRaiseSchema.parse(raise);
  const current = budget.max_cost_usd;

  if (next === undefined || next === current) return budget;

  if (next !== null && (current === null || next < current)) {
    throw new Error(
      `The budget can only be raised: max_cost_usd is ${current ?? "unlimited"}`,
    );
  }

  return { ...budget, max_cost_usd: next };
}

/** An edit without a message must change the limit. Record which turn it applies to. */
export function idleBudgetUpdate(task: Task, raise: unknown) {
  const budget = raisedBudget(task.budget, raise);

  if (budget.max_cost_usd === task.budget.max_cost_usd) {
    throw new Error("Choose a changed budget limit to apply.");
  }

  return {
    budget,
    budget_raised_for_turn:
      budget.max_cost_usd === null ? undefined : task.turn,
  };
}
