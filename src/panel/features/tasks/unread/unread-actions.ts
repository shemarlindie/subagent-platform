import type { ReadState } from "../../../../core/shared/tasks/conversation/unread.ts";
import { readFields } from "../../../../core/shared/tasks/task-list.ts";
import type { NewMark, Snapshot, Task } from "../../../app/state/types.ts";
import { quote, type UndoEntry } from "../../../app/state/undo-history.ts";
import { chunks } from "../../../shared/utils/chunks.ts";
import {
  currentTasks,
  refreshTasks,
  settleTaskBatches,
  taskBatchWarning,
  TaskChangeError,
  type TaskBatchContext,
  type TaskBatchFailure,
} from "../controls/task-batches.ts";

/** What marking a task read needs, which a compact preview also has. */
type ReadTarget = Pick<Task, "id" | "title" | "read_through"> & {
  unread?: boolean;
};

type ReadFields = Pick<Task, "unread" | "read_through">;

type PendingRead = { shown: ReadFields; previous: ReadFields };

type ReadOutcome = { changed: ReadTarget[]; failure?: TaskBatchFailure };

type SingleMark =
  { read: true; through?: number } | { read: false; from?: number };

type Mark = SingleMark | "restore" | "all";

const fieldsOf = (task: ReadTarget): ReadFields =>
  task.unread ? { unread: true, read_through: task.read_through } : {};

function readTarget(task: ReadTarget): ReadTarget {
  return { id: task.id, title: task.title, ...fieldsOf(task) };
}

function requested(task: ReadTarget, mark: Mark): ReadFields {
  if (mark === "restore") return fieldsOf(task);
  if (mark === "all" || mark.read) return {};

  return mark.from === undefined
    ? { unread: true }
    : { unread: true, read_through: mark.from - 1 };
}

function withFields(task: Task, fields: ReadFields): Task {
  const { unread: _unread, read_through: _through, ...rest } = task;

  return { ...rest, ...fields };
}

function readLabel(tasks: ReadTarget[], read: boolean) {
  const title = tasks.length === 1 && tasks[0]?.title;
  const target = title ? quote(title) : `${tasks.length} tasks`;

  return `Marked ${target} ${read ? "read" : "unread"}`;
}

/** Limits concurrent requests for read actions the service takes one task at a time. */
async function changeReadState(
  tasks: ReadTarget[],
  apply: (task: ReadTarget) => Promise<void>,
): Promise<ReadOutcome> {
  const changed: ReadTarget[] = [];
  let failure: TaskBatchFailure | undefined;

  for (const batch of chunks(tasks, 16)) {
    const results = await Promise.allSettled(batch.map(apply));

    batch.forEach((task, index) => {
      const result = results[index];

      if (result?.status === "fulfilled") {
        changed.push(task);
      } else if (result?.status === "rejected") {
        failure ??= { count: 0, error: result.reason };
        failure.count++;
      }
    });
  }

  return { changed, failure };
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
  private automatic = new Map<string, Set<Promise<ReadState>>>();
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
    this.settled.delete(id);

    const reads = this.automatic.get(id) ?? new Set<Promise<ReadState>>();

    const call = this.context.tool<ReadState>("app_set_task_read", {
      task_id: id,
      read: true,
      through,
    });

    reads.add(call);
    this.automatic.set(id, reads);

    try {
      const result = await call;
      if (this.sent.get(id) !== through || this.context.closed()) return;

      this.context.patch({
        tasks: this.context
          .snapshot()
          .tasks.map((row) =>
            row.id === id
              ? this.keepWatchedRead(withFields(row, readFields(result)))
              : row,
          ),
      });
    } catch {
      if (this.sent.get(id) !== through) return;
      this.sent.delete(id);
      if (settled !== undefined) this.settled.set(id, settled);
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
  markRead(task: ReadTarget, through?: number) {
    return this.remember(task, { read: true, through }, "read");
  }

  /** Marks a task unread without moving its read point. */
  markUnread(task: Task) {
    // Undo clears only the manual flag, leaving the cursor where it is.
    return this.remember(task, { read: false }, "unread", 0);
  }

  /** Marks a task unread from event `from` on. */
  markUnreadFrom(task: Task, from: number) {
    // The reader can leave Chat or receive more replies before Undo.
    const { chat } = this.context.snapshot();
    const through = chat?.task === task.id ? chat.cursor : undefined;

    return this.remember(
      task,
      { read: false, from },
      "unread from a reply",
      through,
    );
  }

  /** Marks an unread task read, and any other task unread. */
  toggle(task: Task) {
    return task.unread ? this.markRead(task) : this.markUnread(task);
  }

  /** Marks everything so far in these tasks read. */
  async markAllRead(tasks: Task[]) {
    const { failure } = await this.setMany(tasks, true);
    if (failure) throw new TaskChangeError(failure);
  }

  /** Changes one task and remembers its read point when the change starts. */
  private remember(
    task: ReadTarget,
    mark: SingleMark,
    label: string,
    undoThrough?: number,
  ) {
    let before: ReadTarget;

    const run = async (action: Mark) => {
      const { failure } = await this.apply([before], action);
      if (failure) throw new TaskChangeError(failure);
    };

    return this.context.undo.change(
      () => {
        const current =
          this.context.snapshot().tasks.find((row) => row.id === task.id) ??
          task;

        before = readTarget(current);

        return run(mark);
      },
      () => ({
        label: `Marked ${quote(before.title)} ${label}`,
        undo: () =>
          run(before.unread ? "restore" : { read: true, through: undoThrough }),
        redo: () => run(mark),
      }),
    );
  }

  /** Changes the eligible tasks' read state as one undo step. */
  async setMany(tasks: Task[], read: boolean): Promise<ReadOutcome> {
    const eligible = (task: Task) => Boolean(task.unread) === read;
    if (!tasks.some(eligible) || this.context.closed()) return { changed: [] };

    let reversible: ReadTarget[] = [];
    const mark: Mark = read ? "all" : { read: false };

    const replay = async (action: Mark) => {
      const { changed: tasks, failure } = await this.apply(reversible, action);
      if (failure && !tasks.length) throw failure.error;
      changed(tasks);

      return failure ? { warning: taskBatchWarning(0, failure) } : undefined;
    };

    const entry: UndoEntry = {
      label: "",
      toast: true,
      undo: () => replay(read ? "restore" : { read: true, through: 0 }),
      redo: () => replay(mark),
    };

    const changed = (tasks: ReadTarget[]) => {
      reversible = tasks;
      entry.label = readLabel(tasks, read);

      entry.items =
        tasks.length > 1 ? tasks.map((task) => task.title) : undefined;
    };

    return this.context.undo.change(
      async () => {
        const changing = currentTasks(tasks, this.context.snapshot().tasks)
          .filter(eligible)
          .map(readTarget);

        return changing.length ? this.apply(changing, mark) : { changed: [] };
      },
      (outcome) => {
        if (!outcome.changed.length) return undefined;
        changed(outcome.changed);

        return entry;
      },
    );
  }

  /** Cover the entire action, including batches that haven't started yet. */
  private async apply(tasks: ReadTarget[], mark: Mark): Promise<ReadOutcome> {
    if (this.context.closed()) return { changed: [] };

    const before = this.context.snapshot();
    const held = this.held;

    for (const task of tasks) {
      this.sent.delete(task.id);
      this.settled.delete(task.id);

      this.pending.set(task.id, {
        previous: fieldsOf(task),
        shown: requested(task, mark),
      });
    }

    const divider = this.show(before, mark);

    const outcome =
      mark === "all"
        ? await this.allRead(tasks)
        : await changeReadState(tasks, async (task) => {
            const result = await this.write(task, mark);
            const change = this.pending.get(task.id);
            if (change) change.shown = readFields(result);
          });

    this.context.invalidateListReads();
    const state = this.context.snapshot();
    const { selected } = before;
    const saved = new Set(outcome.changed.map((task) => task.id));

    const rollback =
      selected && this.pending.has(selected) && !saved.has(selected);

    if (selected && this.held === selected && this.pending.has(selected)) {
      if (rollback) {
        this.held = held;
      } else if (mark === "all" || (mark !== "restore" && mark.read)) {
        this.release(selected);
      }
    }

    const restoreDivider =
      rollback &&
      before.scopeVersion === state.scopeVersion &&
      selected === state.selected &&
      state.newMark === divider;

    this.context.patch({
      tasks: state.tasks.map((task) => {
        const change = this.pending.get(task.id);

        if (!change) return task;
        const fields = saved.has(task.id) ? change.shown : change.previous;

        return this.keepWatchedRead(withFields(task, fields));
      }),
      newMark: restoreDivider ? before.newMark : state.newMark,
    });

    this.pending.clear();
    refreshTasks(this.context);

    return outcome;
  }

  /** Move the open Chat's divider with its read point. A manual flag leaves it alone. */
  private show(before: Snapshot, mark: Mark): NewMark | undefined {
    const { selected } = before;
    const open = selected ? this.pending.get(selected) : undefined;
    if (open?.shown.unread) this.held = selected;

    const move =
      mark === "restore" ||
      mark === "all" ||
      (mark.read ? mark.through !== 0 : mark.from !== undefined);

    const newMark =
      selected && open && move
        ? {
            task: selected,
            through: open.shown.read_through,
            revision: (before.newMark?.revision ?? 0) + 1,
          }
        : before.newMark;

    this.context.patch({
      tasks: before.tasks.map((task) => this.project(task) ?? task),
      newMark,
    });

    return newMark;
  }

  private async allRead(tasks: ReadTarget[]): Promise<ReadOutcome> {
    const { changed, failure } = await settleTaskBatches(
      tasks,
      async (batch) => {
        await this.context.tool("app_mark_tasks_read", {
          task_ids: batch.map((task) => task.id),
        });

        return batch;
      },
    );

    return { changed: changed.flat(), failure };
  }

  private async write(task: ReadTarget, mark: Exclude<Mark, "all">) {
    const task_id = task.id;

    if (mark !== "restore" && mark.read) {
      return this.context.tool<ReadState>("app_set_task_read", {
        task_id,
        read: true,
        ...(mark.through === undefined ? {} : { through: mark.through }),
      });
    }

    // Even an automatic read superseded on screen can still advance the service cursor.
    const reads = this.automatic.get(task_id);
    if (reads) await Promise.allSettled(reads);

    const event_id =
      mark === "restore" ? (task.read_through ?? 0) + 1 : mark.from;

    if (event_id !== undefined) {
      const state = await this.context.tool<ReadState>(
        "app_mark_task_unread_from",
        { task_id, event_id },
      );

      if (mark !== "restore" || state.unread) return state;
      // Undo also restores a manual flag when no replies follow the read point.
    }

    return this.context.tool<ReadState>("app_set_task_read", {
      task_id,
      read: false,
    });
  }
}
