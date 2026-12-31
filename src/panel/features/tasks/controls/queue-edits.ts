import type { QueuedMessage } from "../../../../core/shared/tasks/model.ts";
import type { Task } from "../../../app/state/types.ts";
import { taskView } from "../../../app/state/undo-history.ts";
import type { TaskBatchContext } from "./task-batches.ts";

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
  context: TaskBatchContext,
  task: Task,
  redo: Step,
  { changed = () => true, label, items, toast, undo }: QueueChange,
) {
  if (context.snapshot().busy || context.closed()) return redo();

  const replay = async (step: Step) => {
    const error = await step();
    if (error) throw new Error(error);
    if (!changed()) throw new Error("There is nothing left to change.");
  };

  return context.undo.change(redo, (error) =>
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

export function withEditedMessage(
  task: Task,
  saved: QueuedMessage[],
  id: string,
) {
  const edited = saved.find((m) => m.id === id);
  if (!edited) return task;
  const { message, original } = edited;

  return {
    ...task,
    queue: task.queue.map((m) =>
      m.id === id && !m.recorded ? { ...m, message, original } : m,
    ),
  };
}

/** Reorder shared, movable IDs in their current slots. Keep the latest message objects. */
export function withQueueOrder(task: Task, saved: QueuedMessage[]) {
  const movable = task.queue.filter((m) => !m.recorded);

  const ordered = saved.flatMap(({ id }) => movable.filter((m) => m.id === id));

  const ids = new Set(ordered.map((m) => m.id));

  const queue = task.queue.map((m) =>
    ids.has(m.id) ? (ordered.shift() ?? m) : m,
  );

  return { ...task, queue };
}

export function withoutQueuedMessages(task: Task, ids: string[]) {
  const queue = task.queue.filter((m) => !ids.includes(m.id));
  const next = { ...task, queue, queued_messages: queue.length };
  if (!queue.length && !task.retry_pending) delete next.queue_paused;

  return next;
}
