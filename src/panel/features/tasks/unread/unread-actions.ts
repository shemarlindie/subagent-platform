import type {
  ReadChange,
  ReadResult,
} from "../../../../core/shared/tasks/conversation/unread.ts";
import { readFields } from "../../../../core/shared/tasks/task-list.ts";
import type { NewMark, Snapshot, Task } from "../../../app/state/types.ts";
import { quote } from "../../../app/state/undo-history.ts";
import {
  currentTasks,
  refreshTasks,
  settleTaskBatches,
  taskBatchEntry,
  TaskChangeError,
  type TaskBatchContext,
  type TaskBatchFailure,
} from "../controls/task-batches.ts";
import { findTask } from "../list/selectors.ts";

/** What marking a task needs, which a compact preview also has. */
type ReadTarget = Pick<
  Task,
  "id" | "title" | "read_through" | "last_activity"
> & { unread?: boolean };

type ReadFields = Pick<Task, "unread" | "read_through">;

type PendingRead = { shown: ReadFields; previous: ReadFields };

type ReadOutcome = { changed: ReadTarget[]; failure?: TaskBatchFailure };

type Mark = (task: ReadTarget) => ReadChange;

const readThrough =
  (through: number): Mark =>
  ({ id }) => ({ task_id: id, read: true, event_id: through });

/** Reads through the newest activity each task showed when chosen, so later replies stay unread. */
function readShown(tasks: ReadTarget[]): Mark {
  const shown = new Map(tasks.map((task) => [task.id, task.last_activity]));

  return (task) => readThrough(shown.get(task.id) ?? 0)(task);
}

const unreadFrom =
  (from?: number): Mark =>
  ({ id }) => ({ task_id: id, read: false, event_id: from });

/** Puts an unread task back at its read point. */
const restore: Mark = (task) => unreadFrom((task.read_through ?? 0) + 1)(task);

/** Reads through zero, which clears just the manual flag. */
const clearFlag = readThrough(0);

const fieldsOf = (task: ReadTarget): ReadFields =>
  task.unread ? { unread: true, read_through: task.read_through } : {};

const readTarget = (task: ReadTarget): ReadTarget => ({
  id: task.id,
  title: task.title,
  ...fieldsOf(task),
});

function requested({ read, event_id }: ReadChange): ReadFields {
  if (read) return {};

  return event_id === undefined
    ? { unread: true }
    : { unread: true, read_through: event_id - 1 };
}

function withFields(task: Task, fields: ReadFields): Task {
  const { unread: _unread, read_through: _through, ...rest } = task;

  return { ...rest, ...fields };
}

/** Tracks reading in Chat and records only deliberate changes in the undo history. */
export class UnreadActions {
  /** The open task marked unread, until the user scrolls to or from the end or leaves. */
  private held?: string;
  /** The open task while its Chat is on screen at the latest message. */
  private watched?: string;
  /** The Chat cursor each task was last read through, so repeated renders send it once. */
  private sent = new Map<string, number>();
  /** Cursors still being saved, including earlier reads superseded on screen. */
  private automatic = new Map<string, Set<Promise<ReadResult>>>();
  /** The service's read point for a watched task shown as read until Chat catches up. */
  private settled = new Map<string, number>();
  private pending = new Map<string, PendingRead>();

  constructor(private context: TaskBatchContext) {}

  /** Records a displayed Chat cursor. A failure can retry on the next render. */
  async readThrough(task: Task, through: number) {
    const { id } = task;
    const settled = this.settled.get(id);

    if (
      !(task.unread || (settled !== undefined && settled <= through)) ||
      this.held === id ||
      this.pending.has(id) ||
      this.sent.get(id) === through ||
      this.context.closed()
    ) {
      return;
    }

    this.sent.set(id, through);

    const reads = this.automatic.get(id) ?? new Set<Promise<ReadResult>>();

    const call = this.write([{ task_id: id, read: true, event_id: through }]);

    reads.add(call);
    this.automatic.set(id, reads);

    try {
      const [state] = (await call).tasks;
      if (this.sent.get(id) !== through || this.context.closed()) return;

      // A newer list can move the read point while this cursor is saving.
      if (this.settled.get(id) === settled) this.settled.delete(id);

      this.context.patch({
        tasks: this.context
          .snapshot()
          .tasks.map((row) =>
            row.id === id
              ? this.keepWatchedRead(withFields(row, readFields(state)))
              : row,
          ),
      });
    } catch {
      if (this.sent.get(id) !== through) return;
      this.sent.delete(id);
    } finally {
      reads.delete(call);
      if (!reads.size) this.automatic.delete(id);
    }
  }

  /** Sets the task whose Chat is on screen at its latest message, if any. */
  watch(taskId: string | undefined) {
    this.watched = taskId;
  }

  /** Pending choices take priority over the rule keeping a watched Chat read. */
  settle(tasks: Task[]): Task[] {
    if (!this.pending.size && (!this.watched || this.held === this.watched)) {
      return tasks;
    }

    return tasks.map(
      (task) => this.project(task) ?? this.keepWatchedRead(task),
    );
  }

  /** A newer reply may already be waiting when a read returns. */
  private keepWatchedRead(task: Task) {
    if (this.watched !== task.id || this.held === task.id || !task.unread) {
      return task;
    }

    this.settled.set(task.id, task.read_through ?? 0);

    return withFields(task, {});
  }

  /** Only accepted lists can replace the read fields we roll back to. */
  private project(task: Task) {
    const change = this.pending.get(task.id);
    if (!change) return;
    change.previous = fieldsOf(task);

    return withFields(task, change.shown);
  }

  /** Whether reading the open task should leave a manual unread mark alone. */
  holds(taskId: string) {
    return this.held === taskId;
  }

  /** Ends a hold once the user moves through the held task's Chat or opens another task. */
  release(taskId: string) {
    if (this.held === taskId) this.held = undefined;
    // A new visit may need to clear a mark set elsewhere at the same cursor.
    if (!this.automatic.has(taskId)) this.sent.delete(taskId);
  }

  /** Marks a task read, clearing the open task's "New" divider. */
  markRead(task: ReadTarget, through = task.last_activity ?? 0) {
    return this.remember(task, readThrough(through), "read");
  }

  markUnread(task: Task) {
    return this.remember(task, unreadFrom(), "unread", clearFlag);
  }

  /** Undo stops at the cursor the reader saw, even if they leave Chat. */
  markUnreadFrom(task: Task, from: number) {
    const { chat } = this.context.snapshot();
    const through = chat?.task === task.id ? chat.cursor : 0;

    return this.remember(
      task,
      unreadFrom(from),
      "unread from a reply",
      readThrough(through),
    );
  }

  toggle(task: Task) {
    return task.unread ? this.markRead(task) : this.markUnread(task);
  }

  async markAllRead(tasks: Task[]) {
    const { failure } = await this.setMany(tasks, true);
    if (failure) throw new TaskChangeError(failure);
  }

  /** Changes one task and remembers its read point when the change starts. */
  private remember(
    task: ReadTarget,
    mark: Mark,
    label: string,
    undo = clearFlag,
  ) {
    let before: ReadTarget;

    const run = async (action: Mark) => {
      const { failure } = await this.apply([before], action);
      if (failure) throw new TaskChangeError(failure);
    };

    return this.context.undo.change(
      () => {
        before = readTarget(findTask(this.context.snapshot(), task.id) ?? task);

        return run(mark);
      },
      () => ({
        label: `Marked ${quote(before.title)} ${label}`,
        undo: () => run(before.unread ? restore : undo),
        redo: () => run(mark),
      }),
    );
  }

  /** Changes the eligible tasks' read state as one undo step. */
  async setMany(tasks: Task[], read: boolean): Promise<ReadOutcome> {
    const eligible = (task: Task) => Boolean(task.unread) === read;
    if (!tasks.some(eligible) || this.context.closed()) return { changed: [] };

    const mark = read ? readShown(tasks) : unreadFrom();

    return this.context.undo.change(
      async () => {
        const changing = currentTasks(tasks, this.context.snapshot().tasks)
          .filter(eligible)
          .map(readTarget);

        return changing.length ? this.apply(changing, mark) : { changed: [] };
      },
      ({ changed }) =>
        taskBatchEntry(
          changed,
          (target) => `Marked ${target} ${read ? "read" : "unread"}`,
          (tasks) => this.apply(tasks, read ? restore : clearFlag),
          (tasks) => this.apply(tasks, mark),
        ),
    );
  }

  /** Cover the entire action, including batches that haven't started yet. */
  private async apply(tasks: ReadTarget[], mark: Mark): Promise<ReadOutcome> {
    if (this.context.closed()) return { changed: [] };

    const before = this.context.snapshot();
    const held = this.held;

    const changes = tasks.map((task) => {
      const change = mark(task);
      this.sent.delete(task.id);
      this.settled.delete(task.id);

      this.pending.set(task.id, {
        previous: fieldsOf(task),
        shown: requested(change),
      });

      return change;
    });

    const open = changes.find((change) => change.task_id === before.selected);
    const divider = this.show(before, open);

    // Even an automatic read superseded on screen can still advance the service cursor.
    await Promise.allSettled(
      tasks.flatMap(({ id }) => [...(this.automatic.get(id) ?? [])]),
    );

    const { changed: results, failure } = await settleTaskBatches(
      changes,
      (batch) => this.write(batch),
    );

    const saved = new Map(
      results
        .flatMap((result) => result.tasks)
        .map((state) => [state.task_id, readFields(state)]),
    );

    this.context.invalidateListReads();
    const state = this.context.snapshot();
    const rollback = open && !saved.has(open.task_id);

    if (open && this.held === open.task_id) {
      if (rollback) this.held = held;
      else if (open.read) this.release(open.task_id);
    }

    const restoreDivider =
      rollback &&
      before.scopeVersion === state.scopeVersion &&
      before.selected === state.selected &&
      state.newMark === divider;

    this.context.patch({
      tasks: state.tasks.map((task) => {
        const change = this.pending.get(task.id);

        if (!change) return task;

        return this.keepWatchedRead(
          withFields(task, saved.get(task.id) ?? change.previous),
        );
      }),
      newMark: restoreDivider ? before.newMark : state.newMark,
    });

    this.pending.clear();
    void refreshTasks(this.context);

    const changed = tasks.filter((task) => saved.has(task.id));
    const count = tasks.length - changed.length;
    if (!count) return { changed };

    return {
      changed,
      failure: { count, error: failure?.error ?? new Error("Task not found") },
    };
  }

  /** Move the open Chat's divider with its read point. A manual flag leaves it alone. */
  private show(before: Snapshot, open?: ReadChange): NewMark | undefined {
    if (open && !open.read) this.held = open.task_id;

    const newMark = open?.event_id
      ? {
          task: open.task_id,
          through: requested(open).read_through,
          revision: (before.newMark?.revision ?? 0) + 1,
        }
      : before.newMark;

    this.context.patch({
      tasks: before.tasks.map((task) => this.project(task) ?? task),
      newMark,
    });

    return newMark;
  }

  private write(changes: ReadChange[]) {
    return this.context.tool<ReadResult>("set_tasks_read", { changes });
  }
}
