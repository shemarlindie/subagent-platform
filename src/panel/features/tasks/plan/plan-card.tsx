import { Collapsible } from "@base-ui/react/collapsible";
import { useLayoutEffect, useRef } from "react";

import {
  currentPlanStep,
  planProgress,
  type TaskPlan,
} from "../../../../core/shared/tasks/plan.ts";
import { Chevron } from "../../../shared/components/chevron.tsx";
import { useAnimatedHeight } from "../../../shared/components/motion/use-animated-height.ts";
import { PlanStepIcon, type PlanStepState } from "./plan-step-icon.tsx";
import { PlanSteps } from "./plan-steps.tsx";

export type PlanDisclosure = {
  plan: TaskPlan;
  stepsKey: string;
  open: boolean;
  setOpen: (open: boolean) => void;
};

type PlanCardProps = {
  disclosure: PlanDisclosure;
  /** The worker is at work on its current step. */
  working: boolean;
  /** Called after the card changes size, so Chat can stay at its latest message. */
  onResize?: () => void;
};

/** The worker's plan above Chat's composer while it has steps left. */
export function PlanCard({ disclosure, working, onResize }: PlanCardProps) {
  const card = useRef<HTMLDivElement>(null);
  const { plan, stepsKey, open, setOpen } = disclosure;
  const stale = Boolean(plan.stale);
  const shape = `${open}\n${stepsKey}`;
  const lastShape = useRef(shape);

  // Only animate edits to the list. Base UI owns the disclosure transition.
  useAnimatedHeight(card, stepsKey);

  useLayoutEffect(() => {
    // Measuring a shorter card can clamp Chat before the animation starts.
    if (shape !== lastShape.current) onResize?.();
    lastShape.current = shape;
  }, [shape, onResize]);

  const { done, total } = planProgress(plan.steps);
  const count = `${done} of ${total}`;
  let state: PlanStepState = working ? "working" : "paused";
  if (stale) state = "stale";

  const title = stale ? "Plan from before your last message" : "Plan";
  const label = `${title}, ${count} steps done`;

  const current =
    currentPlanStep(plan.steps) ??
    plan.steps.find((s) => s.status === "pending");

  // Keep the same trigger so focus survives the label swap.
  return (
    <Collapsible.Root
      ref={card}
      className="plan-card"
      role="region"
      aria-label={label}
      open={open}
      onOpenChange={setOpen}
    >
      <Collapsible.Trigger className="plan-card-row">
        {!open && !stale ? (
          <span key="step" className="plan-card-label motion-swap">
            <PlanStepIcon status={current?.status ?? "pending"} state={state} />
            <span className="plan-card-current">{current?.content}</span>
          </span>
        ) : (
          <span key="plan" className="plan-card-label motion-swap">
            <span className="plan-card-current plan-card-title">{title}</span>
          </span>
        )}
        <span className="plan-card-count">
          {count}
          <Chevron size={9} />
        </span>
      </Collapsible.Trigger>
      <Collapsible.Panel className="collapse-panel">
        <div className="plan-card-steps scroll-fade">
          <PlanSteps steps={plan.steps} state={state} />
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
