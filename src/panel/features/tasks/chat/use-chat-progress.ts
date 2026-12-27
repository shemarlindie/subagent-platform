import type { ChatChild } from "../../../../core/shared/tasks/conversation/child-chat.ts";
import {
  pinnedPlan,
  type TaskPlan,
} from "../../../../core/shared/tasks/plan.ts";
import { useSessionState } from "../../../app/state/session/use-session-state.ts";
import { useChildCards } from "./timeline/use-child-cards.tsx";

/** Keep the reader's agent open through plan revisions. Only explicit toggles switch cards. */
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

  const {
    live,
    historyCard,
    open: agentsOpen,
    close,
  } = useChildCards(pinned, () => {
    if (plan) update({ collapsedPlanKey: stepsKey });
  });

  const open = !agentsOpen && collapsedKey !== stepsKey;

  function setOpen(next: boolean) {
    if (next) close();
    update({ collapsedPlanKey: next ? undefined : stepsKey });
  }

  return {
    live,
    historyCard,
    plan: plan && { plan, stepsKey, open, setOpen },
  };
}
