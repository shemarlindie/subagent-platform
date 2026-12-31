import type { Task } from "../../../app/state/types.ts";
import {
  taskView,
  type UndoRecorder,
} from "../../../app/state/undo-history.ts";

/** Resolves with the failure message, or nothing once it's done. */
type Step = () => Promise<string | undefined>;

/** Read after every step, since each can change less than the one before. */
type QueueChange = {
  changed?: () => boolean;
  label: () => string;
  items?: () => string[] | undefined;
  toast?: boolean;
  undo: Step;
};

/** Makes a queue change and remembers it. Failed writes leave history alone. */
export function changeQueue(
  history: UndoRecorder,
  task: Task,
  redo: Step,
  { changed = () => true, label, items, toast, undo }: QueueChange,
) {
  const replay = async (step: Step) => {
    const error = await step();
    if (error) throw new Error(error);
    if (!changed()) throw new Error("There is nothing left to change.");
  };

  return history.change(redo, (error) =>
    error || !changed()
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
