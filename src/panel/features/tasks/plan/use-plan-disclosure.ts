import type { TaskPlan } from "../../../../core/shared/tasks/plan.ts";
import { useSessionState } from "../../../app/state/session/use-session-state.ts";

/** The plan and pinned agents share this choice, scoped to one list of steps. */
export function usePlanDisclosure(taskId: string, plan?: TaskPlan) {
  const [collapsedKey, update] = useSessionState(
    "task",
    taskId,
    (state) => state.collapsedPlanKey,
  );

  const key = plan?.steps.map((step) => step.content).join("\n");
  const open = key !== undefined && key !== collapsedKey;

  function setOpen(next: boolean) {
    update({ collapsedPlanKey: next ? undefined : key });
  }

  return { key, open, setOpen };
}
