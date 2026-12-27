import { useState } from "react";

import type { ChatChild } from "../../../../core/shared/tasks/conversation/child-chat.ts";
import {
  pinnedPlan,
  type TaskPlan,
} from "../../../../core/shared/tasks/plan.ts";
import { useSessionState } from "../../../app/state/session/use-session-state.ts";
import { ChildCard } from "./timeline/child-card.tsx";
import { useChildFocus } from "./timeline/use-child-focus.ts";

/** Manage the pinned cards and keep each agent's disclosure as it moves into history. */
export function useChatProgress(
  taskId: string,
  current: TaskPlan | undefined,
  pinned: ChatChild[],
) {
  const [collapsedKey, update] = useSessionState(
    "task",
    taskId,
    (state) => state.collapsedPlanKey,
  );

  const plan = pinnedPlan(current);
  const stepsKey = JSON.stringify(plan?.steps.map((step) => step.content));

  const [expanded, setExpanded] = useState<string[]>([]);
  const pinnedIds = new Set(pinned.map((child) => child.id));
  const selected = expanded.findLast((id) => pinnedIds.has(id));

  const { watchFocus, historyTransition } = useChildFocus(selected);

  // A revised plan opens by default unless the reader is inspecting an agent.
  const planOpen = !selected && collapsedKey !== stepsKey;

  function showProgress(card?: "plan" | ChatChild) {
    if (plan) {
      update({ collapsedPlanKey: card === "plan" ? undefined : stepsKey });
    }

    setExpanded((previous) => [
      ...previous.filter((key) => !pinnedIds.has(key)),
      ...(card && card !== "plan" ? [card.id] : []),
    ]);
  }

  function childCard(child: ChatChild, pinnedHere: boolean, arriving = false) {
    function changeOpen(open: boolean) {
      if (pinnedHere) {
        showProgress(open ? child : undefined);
      } else {
        setExpanded((previous) =>
          open
            ? [...previous, child.id]
            : previous.filter((id) => id !== child.id),
        );
      }
    }

    return (
      <ChildCard
        watchFocus={watchFocus}
        key={child.id}
        child={child}
        pinned={pinnedHere}
        open={pinnedHere ? selected === child.id : expanded.includes(child.id)}
        onOpenChange={changeOpen}
        arriving={arriving}
      />
    );
  }

  const agents = pinned.length > 0 && (
    <div
      className="child-roster scroll-fade"
      onTransitionEnd={historyTransition}
    >
      {pinned.map((child) => childCard(child, true))}
    </div>
  );

  return {
    agents,
    plan: plan && {
      plan,
      stepsKey,
      open: planOpen,
      setOpen: (open: boolean) => showProgress(open ? "plan" : undefined),
    },
    historyCard: (child: ChatChild, arriving: boolean) =>
      childCard(child, false, arriving),
  };
}
