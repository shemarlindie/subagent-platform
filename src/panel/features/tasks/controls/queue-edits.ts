import type { QueuedMessage } from "../../../../core/shared/tasks/model.ts";
import type { Task } from "../../../app/state/types.ts";
import { taskView, type UndoEntry } from "../../../app/state/undo-history.ts";
import { findTask } from "../list/selectors.ts";
import type { TaskBatchContext } from "./task-batches.ts";

type Step = () => Promise<string | undefined>;

type QueueUndo = Omit<UndoEntry, "undo" | "redo" | "view"> & { undo: Step };

type Position = (message: QueuedMessage) => number;

/** Records queue changes against the last confirmed text and positions. */
export class QueueHistory {
  private readonly restoredOrder = new Map<string, string[]>();

  constructor(private context: TaskBatchContext) {}

  /** An accepted list supplies the current positions. */
  settle() {
    this.restoredOrder.clear();
  }

  /** Restored messages can move other entries before a view confirms membership. */
  confirm(id: string, queue: QueuedMessage[], restored: boolean) {
    if (restored || this.restoredOrder.has(id)) {
      this.restoredOrder.set(
        id,
        queue.map((m) => m.id),
      );
    }
  }

  /** Captures the queue when this change starts. Failed writes leave history alone. */
  change(
    task: Task,
    redo: Step,
    describe: (queue: QueuedMessage[], position: Position) => QueueUndo | false,
  ) {
    const { context } = this;
    if (context.snapshot().busy || context.closed()) return redo();

    let steps: QueueUndo | false = false;

    return context.undo.change(
      () => {
        const { queue } = findTask(context.snapshot(), task.id) ?? task;
        const order = this.restoredOrder.get(task.id);

        steps = describe(queue, (m) => {
          const index = order?.indexOf(m.id) ?? -1;

          return index < 0 ? queue.indexOf(m) : index;
        });

        return redo();
      },
      (error) => {
        if (error || !steps) return undefined;
        const { undo } = steps;

        return {
          ...steps,
          view: taskView(task.id, "chat", task.title),
          undo: () => succeed(undo()),
          redo: () => succeed(redo()),
        };
      },
    );
  }
}

async function succeed(result: Promise<string | undefined>) {
  const error = await result;
  if (error) throw new Error(error);
}

/** Copies confirmed text only while the message is still queued and editable. */
export function withEditedMessage(
  task: Task,
  saved: Pick<Task, "queue">,
  id: string,
) {
  const edit = saved.queue.find((m) => m.id === id);
  if (!edit) return task;

  return {
    ...task,
    queue: task.queue.map((m) =>
      m.id === id && !m.recorded ? { ...m, message: edit.message } : m,
    ),
  };
}

/** Reorder shared, movable IDs in their current slots. Keep the latest message objects. */
export function withQueueOrder(task: Task, saved: Pick<Task, "queue">) {
  const movable = task.queue.filter((m) => !m.recorded);

  const ordered = saved.queue.flatMap(({ id }) =>
    movable.filter((m) => m.id === id),
  );

  const ids = new Set(ordered.map((m) => m.id));

  const queue = task.queue.map((m) =>
    ids.has(m.id) ? (ordered.shift() ?? m) : m,
  );

  return { ...task, queue };
}

/** Removes the targets and unpauses an empty queue unless a retry is pending. */
export function withoutQueuedMessages(task: Task, ids: string[]) {
  const queue = task.queue.filter((m) => !ids.includes(m.id));
  const next = { ...task, queue, queued_messages: queue.length };
  if (!queue.length && !task.retry_pending) delete next.queue_paused;

  return next;
}
