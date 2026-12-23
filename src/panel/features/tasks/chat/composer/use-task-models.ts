import { useEffect } from "react";

import type { ModelChoice } from "../../../../../core/shared/providers/types.ts";
import {
  useController,
  useSnapshot,
} from "../../../../app/state/controller-context.tsx";
import type { Task } from "../../../../app/state/types.ts";
import { taskModelsKey } from "../../shared/task-models.ts";

/** Stable, so a pending read doesn't render memoized fields again. */
const NO_MODELS: ModelChoice[] = [];

/** The models a task's next turn is offered, or none until they arrive. */
export function useTaskModels(task: Task) {
  const controller = useController();
  const key = taskModelsKey(task);
  const { projects, workers } = useSnapshot(["projects", "workers"]);

  useEffect(() => {
    controller.taskDetails.models.follow(task);
  }, [controller, task, projects, workers]);

  return useSnapshot((state) => state.taskModels[key]) ?? NO_MODELS;
}
