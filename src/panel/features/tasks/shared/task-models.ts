import {
  optionsForProvider,
  requestedOptions,
} from "../../../../core/shared/providers/options.ts";
import type { ModelChoice } from "../../../../core/shared/providers/types.ts";
import type { Snapshot, Task } from "../../../app/state/types.ts";
import { reuseUnchanged } from "../../../shared/utils/reuse-unchanged.ts";

interface TaskModelReadsContext {
  snapshot(): Snapshot;
  patch(patch: Partial<Snapshot>): void;
  tool<T>(name: string, args: Record<string, unknown>): Promise<T>;
}

/** Tasks in a folder with the same provider and settings share their models. */
export const taskModelsKey = ({
  provider,
  provider_options: options,
  repository,
}: Task) =>
  JSON.stringify([
    provider,
    repository,
    requestedOptions(optionsForProvider(options, provider)),
  ]);

/**
 * Reads the models a task's next turn is offered. They follow the settings the
 * task started with, which can differ from those new tasks use.
 */
export class TaskModelReads {
  private latest = new Map<string, readonly unknown[]>();

  constructor(private context: TaskModelReadsContext) {}

  /**
   * Reads a task's models once, and again after its settings or status, the
   * project list or the workers change. A view can call it on every render.
   */
  follow(task: Task) {
    const { projects, workers } = this.context.snapshot();
    const key = taskModelsKey(task);
    const basis = [key, task.status, projects, workers];
    const latest = this.latest.get(task.id);
    if (latest && basis.every((value, i) => value === latest[i])) return;

    this.latest.set(task.id, basis);

    this.context
      .tool<{ models: ModelChoice[] }>("app_list_task_models", {
        task_id: task.id,
      })
      .then(
        ({ models }) => {
          if (this.latest.get(task.id) !== basis) return;
          const { taskModels } = this.context.snapshot();

          this.context.patch({
            taskModels: {
              ...taskModels,
              [key]: reuseUnchanged(taskModels[key], models),
            },
          });
        },
        // Earlier models stay until a later read succeeds.
        () => undefined,
      );
  }
}
