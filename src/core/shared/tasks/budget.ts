import { budgetRaiseSchema, type Start, type Task } from "./model.ts";

/** A follow-up can raise or remove the cost limit. */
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

/** An idle raise clears this turn's limit prompt without starting another turn. */
export function idleBudgetUpdate(task: Task, raise: unknown) {
  const budget = raisedBudget(task.budget, raise);

  if (budget.max_cost_usd === task.budget.max_cost_usd) {
    throw new Error("Choose a changed budget limit to apply.");
  }

  return {
    budget,
    budget_raised_for_turn:
      budget.max_cost_usd === null
        ? undefined
        : { turn: task.turn, cost: true as const },
  };
}
