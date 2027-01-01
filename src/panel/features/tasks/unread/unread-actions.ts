import type {
  ReadChange,
  ReadResult,
} from "../../../../core/shared/tasks/conversation/unread.ts";
import { readFields } from "../../../../core/shared/tasks/task-list.ts";
import type { Snapshot, Task } from "../../../app/state/types.ts";
import {
  currentTasks,
  refreshTasks,
  settleTaskBatches,
  taskBatchEntry,
  TaskChangeError,
  type TaskBatchContext,
  type TaskBatchFailure,
} from "../controls/task-batches.ts";

/** What marking a task needs, which a compact preview also has. */
type ReadTarget = Pick<
  Task,
  "id" | "title" | "read_through" | "last_activity"
> & { unread?: boolean };

type ReadFields = Pick<Task, "unread" | "read_through">;

type PendingRead = { shown: ReadFields; previous: ReadFields };

/** A Chat cursor sent to the service, and whether it is still being saved. */
type SentRead = { through: number; saving: boolean };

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

/** Puts an unread task back at its read point. Reading a read one through zero clears just the manual flag. */
const restore =
  (through = 0): Mark =>
  (task) =>
    (task.unread
      ? unreadFrom((task.read_through ?? 0) + 1)
      : readThrough(through))(task);

const fieldsOf = (task: ReadTarget): ReadFields =>
  task.unread ? { unread: true, read_through: task.read_through } : {};

/** What an undo step keeps, without the task's text. */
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
  private sent = new Map<string, SentRead>();
  /** The service's read point for a watched task shown as read until Chat catches up. */
  private settled = new Map<string, number>();
  private pending = new Map<string, PendingRead>();
  /** Saves run one at a time, so an earlier read never overrides a later choice. */
  private saving: Promise<unknown> = Promise.resolve();

  constructor(private context: TaskBatchContext) {}

  /** Records a displayed Chat cursor. A failure can retry on the next render. */
  async readThrough(task: Task, through: number) {
    const { id } = task;
    const settled = this.settled.get(id);

    if (
      !(task.unread || (settled !== undefined && settled <= through)) ||
      this.held === id ||
      this.sent.get(id)?.through === through ||
      this.context.closed()
    ) {
      return;
    }

    const read = { through, saving: true };
    this.sent.set(id, read);

    try {
      const { tasks } = await this.save(() =>
        this.write([{ task_id: id, read: true, event_id: through }]),
      );

      read.saving = false;
      // A newer read or a choice replaces this one.
      if (this.sent.get(id) !== read || this.context.closed()) return;

      // A newer list can move the read point while this cursor is saving.
      if (this.settled.get(id) === settled) this.settled.delete(id);

      this.context.patch({
        tasks: this.context
          .snapshot()
          .tasks.map((row) =>
            row.id === id
              ? this.keepWatchedRead(withFields(row, readFields(tasks[0])))
              : row,
          ),
      });
    } catch {
      if (this.sent.get(id) === read) this.sent.delete(id);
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
    if (!this.sent.get(taskId)?.saving) this.sent.delete(taskId);
  }

  /** Marks a task read, clearing the open task's "New" divider. */
  markRead(task: ReadTarget, through = task.last_activity ?? 0) {
    return this.changeOne(task, readThrough(through), "read");
  }

  markUnread(task: Task) {
    return this.changeOne(task, unreadFrom(), "unread");
  }

  /** Undo stops at the cursor the reader saw, even if they leave Chat. */
  markUnreadFrom(task: Task, from: number) {
    const { chat } = this.context.snapshot();
    const through = chat?.task === task.id ? chat.cursor : 0;

    return this.changeOne(
      task,
      unreadFrom(from),
      "unread from a reply",
      restore(through),
    );
  }

  toggle(task: Task) {
    return task.unread ? this.markRead(task) : this.markUnread(task);
  }

  async markAllRead(tasks: Task[]) {
    const { failure } = await this.setMany(tasks, true);
    if (failure) throw new TaskChangeError(failure);
  }

  /** Changes the eligible tasks' read state as one undo step. */
  setMany(tasks: Task[], read: boolean) {
    return this.change(
      tasks,
      read ? readShown(tasks) : unreadFrom(),
      read ? "read" : "unread",
      { eligible: (task) => Boolean(task.unread) === read, toast: true },
    );
  }

  private async changeOne(
    task: ReadTarget,
    mark: Mark,
    label: string,
    undo?: Mark,
  ) {
    const { failure } = await this.change([task], mark, label, { undo });
    if (failure) throw new TaskChangeError(failure);
  }

  /** Changes tasks from their state when the change starts, and remembers the ones saved. */
  private change(
    tasks: ReadTarget[],
    mark: Mark,
    label: string,
    {
      undo = restore(),
      toast = false,
      eligible = () => true,
    }: {
      undo?: Mark;
      toast?: boolean;
      eligible?: (task: ReadTarget) => boolean;
    },
  ): Promise<ReadOutcome> {
    return this.context.undo.change(
      () => {
        // Reassigned so the undo step doesn't keep the full rows.
        tasks = currentTasks(tasks, this.context.snapshot().tasks)
          .filter(eligible)
          .map(readTarget);

        return this.apply(tasks, mark);
      },
      ({ changed }) =>
        taskBatchEntry(
          changed,
          (target) => `Marked ${target} ${label}`,
          (tasks) => this.apply(tasks, undo),
          (tasks) => this.apply(tasks, mark),
          toast,
        ),
    );
  }

  /** Cover the entire action, including batches that haven't started yet. */
  private async apply(tasks: ReadTarget[], mark: Mark): Promise<ReadOutcome> {
    if (!tasks.length || this.context.closed()) return { changed: [] };

    const before = this.context.snapshot();
    const held = this.held;

    const changes = tasks.map((task) => {
      const change = mark(task);
      this.sent.delete(task.id);

      this.pending.set(task.id, { previous: {}, shown: requested(change) });

      return change;
    });

    const open = changes.find((change) => change.task_id === before.selected);
    this.show(before, open);

    const { changed: results, failure } = await this.save(() =>
      settleTaskBatches(changes, (batch) => this.write(batch)),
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

    this.context.patch({
      tasks: state.tasks.map((task) => {
        const change = this.pending.get(task.id);

        if (!change) return task;

        return this.keepWatchedRead(
          withFields(task, saved.get(task.id) ?? change.previous),
        );
      }),
      newMark:
        rollback && before.selected === state.selected
          ? before.newMark
          : state.newMark,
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
  private show(before: Snapshot, open?: ReadChange) {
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
  }

  /** Starts a save, with all its batches, once earlier ones finish. */
  private save<T>(run: () => Promise<T>) {
    const saving = this.saving.then(run);
    this.saving = saving.catch(() => {});

    return saving;
  }

  private write(changes: ReadChange[]) {
    return this.context.tool<ReadResult>("set_tasks_read", { changes });
  }
}
