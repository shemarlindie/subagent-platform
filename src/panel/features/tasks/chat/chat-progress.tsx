import { createContext, useContext, type ReactNode } from "react";

import { useSnapshot } from "../../../app/state/controller-context.tsx";
import type { Task } from "../../../app/state/types.ts";
import { Presence } from "../../../shared/components/motion/presence.tsx";
import { TaskStatusIcon } from "../list/task-status-icon.tsx";
import { statusTone } from "../list/task-status.ts";
import { PlanCard, type PlanDisclosure } from "../plan/plan-card.tsx";
import { chatStatus } from "./chat-model.ts";

const ChatStatusContext =
  createContext<ReturnType<typeof chatStatus>>(undefined);

type ChatProgressProps = {
  children: ReactNode;
  task?: Task;
  agents: ReactNode;
  plan?: PlanDisclosure;
  /** Called after the plan card changes size. */
  onPlanResize?: () => void;
};

/** Share one activity calculation between the plan and the composer. */
export function ChatProgress({
  children,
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
      <ChatStatusContext value={status}>{children}</ChatStatusContext>
    </>
  );
}

/** Keep the live region mounted when idle and during pending actions. */
export function ChatWorking({ feedback }: { feedback?: string }) {
  const status = useContext(ChatStatusContext);
  const label = feedback ?? status?.label;

  return (
    <div className="chat-working" role="status" aria-atomic="true">
      {status && <TaskStatusIcon tone={statusTone(status.kind)} />}
      {label && (
        <span className="text-ellipsis" title={label}>
          {label}
        </span>
      )}
    </div>
  );
}
