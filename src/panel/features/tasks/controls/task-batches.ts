import type { Snapshot, Task } from "../../../app/state/types.ts";
import { quote, type UndoRecorder } from "../../../app/state/undo-history.ts";
import { chunks } from "../../../shared/utils/chunks.ts";
import { errorMessage } from "../../../shared/utils/error-message.ts";

/** Controller operations shared by pin, archive and read actions. */
export interface TaskBatchContext {
  snapshot(): Snapshot;
  closed(): boolean;
  patch(patch: Partial<Snapshot>): void;
  tool<T>(name: string, args: Record<string, unknown>): Promise<T>;
  /** A view requested before the write settled can still carry the old list. */
  invalidateListReads(): void;
  refresh(): Promise<void>;
  report(error: unknown): void;
  /** Remembers changes the user can undo. */
  undo: UndoRecorder;
}

/** Maximum number of task IDs accepted by the panel's batch tools. */
const TASK_BATCH_LIMIT = 1000;

export type TaskBatchFailure = { count: number; error: unknown };

/** A failed write stays visible when the recovery read clears connection errors. */
export class TaskChangeError extends Error {
  constructor({ error }: TaskBatchFailure) {
    super(errorMessage(error), { cause: error });
  }
}

/** A queued change starts with the latest listed rows, keeping off-page targets. */
export function currentTasks(targets: Task[], listed: Task[]) {
  const current = new Map(listed.map((task) => [task.id, task]));

  return targets.map((task) => current.get(task.id) ?? task);
}

/** Undo names a single task or shows the count with a list of titles. */
export function taskBatchSummary(tasks: Pick<Task, "title">[]) {
  const title = tasks.length === 1 && tasks[0]?.title;

  return {
    target: title ? quote(title) : `${tasks.length} tasks`,
    items: tasks.length > 1 ? tasks.map((task) => task.title) : undefined,
  };
}

/** A failed follow-up read must not turn a saved change into a failed Undo step. */
export function refreshTasks(context: TaskBatchContext) {
  void context.refresh().catch((error) => context.report(error));
}

/** Describes targets that could not be changed. */
export function taskBatchWarning(skipped: number, failure?: TaskBatchFailure) {
  const parts: string[] = [];
  if (skipped) parts.push(`${skipped} skipped.`);

  if (failure) {
    parts.push(`${failure.count} failed. ${errorMessage(failure.error)}`);
  }

  return parts.join(" ");
}

/** Runs one request at a time and preserves the outcome of each batch. */
export async function settleTaskBatches<T, Result>(
  items: T[],
  apply: (batch: T[]) => Promise<Result>,
) {
  const changed: Result[] = [];
  let failure: TaskBatchFailure | undefined;

  for (const batch of chunks(items, TASK_BATCH_LIMIT)) {
    try {
      changed.push(await apply(batch));
    } catch (error) {
      failure ??= { count: 0, error };
      failure.count += batch.length;
    }
  }

  return { changed, failure };
}
