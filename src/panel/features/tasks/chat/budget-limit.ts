import { formatCost, type SpentBudget } from "./chat-model.ts";

/** A response can put spending past the limit. A raise must clear both amounts. */
export function costLimitError(
  { used, allowed }: SpentBudget,
  limit: number | null,
) {
  return limit === null ||
    (Number.isFinite(limit) && limit > Math.max(used, allowed))
    ? undefined
    : "Enter a total above the current limit and the amount spent.";
}

export function budgetNotice({ used, allowed }: SpentBudget) {
  return {
    title: "Cost limit reached",
    detail: "Raise or remove the cost limit.",
    usage: `${formatCost(used)} of ${formatCost(allowed)}`,
  };
}
