import type { ReactNode } from "react";

import { useSnapshot } from "../../../app/state/controller-context.tsx";
import type { Task } from "../../../app/state/types.ts";
import { Presence } from "../../../shared/components/motion/presence.tsx";
import { TaskStatusIcon } from "../list/task-status-icon.tsx";
import { statusTone } from "../list/task-status.ts";
import { PlanCard, type PlanDisclosure } from "../plan/plan-card.tsx";
import { chatStatus } from "./chat-model.ts";

type ChatProgressProps = {
  task?: Task;
  agents: ReactNode;
  plan?: PlanDisclosure;
  /** Called after the plan card changes size. */
  onPlanResize?: () => void;
};

/** The worker's plan and what it is doing now, above the composer. */
export function ChatProgress({
  task,
  agents,
  plan,
  onPlanResize,
}: ChatProgressProps) {
  const { events } = useSnapshot(["events"]);

  const status = chatStatus(task, events);

  // Input, a rate limit and compaction each stop work on the current step.
  const working =
    status?.kind === "running" && status.label !== "Compacting context";

  return (
    <>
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
      <div className="chat-working" role="status" aria-atomic="true">
        {status && (
          <>
            <TaskStatusIcon tone={statusTone(status.kind)} />
            <span className="text-ellipsis" title={status.label}>
              {status.label}
            </span>
          </>
        )}
      </div>
    </>
  );
}
