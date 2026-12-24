import type { PlanStep } from "../../../src/core/shared/tasks/plan-contract.ts";

/** A worker's plan with the step at `current` under way and those before it done. */
export const planAt = (steps: string[], current: number): PlanStep[] =>
  steps.map((content, index) => {
    if (index === current) return { content, status: "in_progress" };

    return { content, status: index < current ? "completed" : "pending" };
  });
