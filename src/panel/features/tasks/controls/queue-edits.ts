import type { Task } from "../../../app/state/types.ts";
import { taskView } from "../../../app/state/undo-history.ts";
import type { TaskBatchContext } from "./task-batches.ts";

/** Resolves with the failure message, or nothing once it's done. */
type Step = () => Promise<string | undefined>;

/** Read after every step, since each can change less than the one before. */
type QueueChange = {
  label: () => string;
  items?: () => string[] | undefined;
  toast?: boolean;
  undo: Step;
};

/** Makes a queue change and remembers it. Failed writes leave history alone. */
export function changeQueue(
  context: TaskBatchContext,
  task: Task,
  redo: Step,
  { label, items, toast, undo }: QueueChange,
) {
  if (context.snapshot().busy || context.closed()) return redo();

  const replay = async (step: Step) => {
    const error = await step();
    if (error) throw new Error(error);
  };

  return context.undo.change(redo, (error) =>
    error
      ? undefined
      : {
          get label() {
            return label();
          },
          get items() {
            return items?.();
          },
          toast,
          view: taskView(task.id, "chat", task.title),
          undo: () => replay(undo),
          redo: () => replay(redo),
        },
  );
}
