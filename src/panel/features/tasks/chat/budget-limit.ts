import { formatCost, type SpentBudget } from "./chat-model.ts";

/** Feedback for an amount that would not raise the limit. */
export const higherCostHint = (current: number) =>
  `Enter a limit higher than ${formatCost(current)}.`;

/** The cost notice both panels show when a task reaches its limit. */
export function budgetNotice({ used, allowed }: SpentBudget) {
  return {
    title: "Cost limit reached",
    detail: "Raise or remove the cost limit.",
    usage: `${formatCost(used)} of ${formatCost(allowed)}`,
  };
}
