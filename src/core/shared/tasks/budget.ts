import type { BudgetChange, Task } from "./model.ts";

/**
 * Raises or removes a task's cost limit, under the same rules with or without
 * a message. Repeating the current limit changes nothing while some of it is
 * left. Returns what to report to the user.
 */
export function changeCostLimit(task: Task, { max_cost_usd }: BudgetChange) {
  const previous = task.budget.max_cost_usd;
  const spent = task.cost_usd ?? null;

  if (max_cost_usd !== null) {
    if (previous === null) {
      throw new Error("A task without a cost limit can't be given one.");
    }

    if (max_cost_usd < previous) {
      throw new Error(
        `The cost limit can only be raised or removed. It is $${previous}.`,
      );
    }

    if (spent !== null && max_cost_usd <= spent) {
      throw new Error(
        `The task already spent $${spent}. Choose a higher cost limit or remove it.`,
      );
    }
  }

  if (max_cost_usd !== previous) {
    // A rejected send restores the original budget object.
    task.budget = { ...task.budget, max_cost_usd };
    task.budget_raised_for_turn = task.turn;
  }

  return { previous_max_cost_usd: previous, cost_usd: spent, max_cost_usd };
}

export type CostLimitChange = ReturnType<typeof changeCostLimit>;
