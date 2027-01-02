import type { TaskView } from "../tasks/model.ts";
import { providerDefinitions } from "./registry.ts";

export const providerTaskFacts = (task: TaskView) =>
  providerDefinitions()
    .find((definition) => definition.id === task.provider)
    ?.taskFacts?.(task);
