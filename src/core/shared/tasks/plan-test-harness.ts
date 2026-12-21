import type { PlanStep } from "./plan-contract.ts";

/** Numbered steps whose labels stay stable as their statuses change. */
export const steps = (...statuses: PlanStep["status"][]): PlanStep[] =>
  statuses.map((status, i) => ({ content: `Step ${i + 1}`, status }));
