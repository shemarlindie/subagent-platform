import type { ReactNode } from "react";

import { useSnapshot } from "../../../app/state/controller-context.tsx";
import type { Task } from "../../../app/state/types.ts";
import { Presence } from "../../../shared/components/motion/presence.tsx";
import { PlanCard, type PlanDisclosure } from "../plan/plan-card.tsx";
import { chatStatus } from "./chat-model.ts";

type ChatProgressProps = {
  task?: Task;
  agents: ReactNode;
  plan?: PlanDisclosure;
  /** Called after the plan card changes size. */
  onPlanResize?: () => void;
};

/** Pinned agents and the worker's plan above the activity line. */
export function ChatProgress({
  task,
  agents,
  plan,
  onPlanResize,
}: ChatProgressProps) {
  const events = useSnapshot((state) => (plan ? state.events : undefined));
  const status = events && chatStatus(task, events);

  // Input, a rate limit and compaction each stop work on the current step.
  const working =
    status?.kind === "running" && status.label !== "Compacting context";

  return (
    <div className="chat-progress-cards">
      {agents}
      {task && (
        <Presence show={Boolean(plan)}>
          {plan && (
            <PlanCard
              disclosure={plan}
              working={working}
              onResize={onPlanResize}
            />
          )}
        </Presence>
      )}
    </div>
  );
}
