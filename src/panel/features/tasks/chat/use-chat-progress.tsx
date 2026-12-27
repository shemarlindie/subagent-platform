import { useState } from "react";

import type { ChatChild } from "../../../../core/shared/tasks/conversation/child-chat.ts";
import {
  pinnedPlan,
  type TaskPlan,
} from "../../../../core/shared/tasks/plan.ts";
import { useSessionState } from "../../../app/state/session/use-session-state.ts";
import { childLifecycleIcons } from "../shared/child-agent-icons.ts";
import { ChildCard } from "./timeline/child-card.tsx";
import { ChildHistory } from "./timeline/child-history.tsx";
import { ChildRoster } from "./timeline/child-roster.tsx";
import {
  childPreview,
  childStatus,
  groupStatus,
} from "./timeline/child-turns.ts";
import { useChildFocus } from "./timeline/use-child-focus.ts";

type ProgressCard = "plan" | "agents";

const childIcons = {
  Running: childLifecycleIcons.started,
  "Activity observed": childLifecycleIcons.started,
  Finished: childLifecycleIcons.completed,
  Interrupted: childLifecycleIcons.interrupted,
  Failed: childLifecycleIcons.interrupted,
  "Outcome not reported": "child-agent-unknown",
} as const;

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
  const [openTurn, setOpenTurn] = useState<number>();
  const first = pinned[0];
  const watchFocus = useChildFocus(first?.id);
  const roster = pinned.length > 1;

  const pinnedIds = new Set(pinned.map((child) => child.id));
  const selected = expanded.findLast((id) => pinnedIds.has(id));

  // A revised plan opens by default unless the reader is inspecting an agent.
  const agentsOpen = roster ? openTurn === first?.turn : Boolean(selected);
  const planOpen = !agentsOpen && collapsedKey !== stepsKey;

  function selectPinned(id?: string) {
    setExpanded((previous) => [
      ...previous.filter((key) => !pinnedIds.has(key)),
      ...(id ? [id] : []),
    ]);
  }

  function show(card?: ProgressCard) {
    if (plan) {
      update({ collapsedPlanKey: card === "plan" ? undefined : stepsKey });
    }

    setOpenTurn(card === "agents" ? first?.turn : undefined);
    if (card !== "agents") selectPinned();
    else if (!roster) selectPinned(first?.id);
  }

  const toggleAgents = (open: boolean) => show(open ? "agents" : undefined);

  function single(child: ChatChild, pinnedHere: boolean, arriving = false) {
    const last = child.rows.at(-1);
    const status = childStatus(child, pinnedHere);

    const preview =
      pinnedHere || last?.kind === "result" ? last?.text : undefined;

    function toggleHistory(open: boolean) {
      setExpanded((previous) =>
        open
          ? [...previous, child.id]
          : previous.filter((id) => id !== child.id),
      );
    }

    return (
      <ChildCard
        watchFocus={watchFocus}
        key={child.id}
        id={child.id}
        icon={childIcons[status]}
        title={child.name}
        status={status}
        preview={preview}
        open={pinnedHere ? agentsOpen : expanded.includes(child.id)}
        onOpenChange={pinnedHere ? toggleAgents : toggleHistory}
        eventId={child.event_id}
        arriving={arriving}
      >
        <div
          className={
            pinnedHere ? "child-history-scroll scroll-fade" : undefined
          }
        >
          <ChildHistory item={child} />
        </div>
      </ChildCard>
    );
  }

  const agents = roster ? (
    <ChildCard
      watchFocus={watchFocus}
      title={`${pinned.length} agents`}
      status={groupStatus(pinned)}
      open={agentsOpen}
      onOpenChange={toggleAgents}
      preview={childPreview(pinned, agentsOpen ? selected : undefined)}
    >
      <ChildRoster
        watchFocus={watchFocus}
        agents={pinned}
        selected={selected}
        onSelect={selectPinned}
      />
    </ChildCard>
  ) : (
    first && single(first, true)
  );

  return {
    agents,
    plan: plan && {
      plan,
      stepsKey,
      open: planOpen,
      setOpen: (open: boolean) => show(open ? "plan" : undefined),
    },
    historyCard: (child: ChatChild, arriving: boolean) =>
      single(child, false, arriving),
  };
}
