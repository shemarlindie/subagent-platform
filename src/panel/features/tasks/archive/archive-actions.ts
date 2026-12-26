import {
  archivable,
  type ArchiveResult,
} from "../../../../core/shared/tasks/archive.ts";
import { tasksInScope } from "../../../app/state/scope-reconciliation.ts";
import type { OpenDialogRequest, Task } from "../../../app/state/types.ts";
import { quote, type UndoEntry } from "../../../app/state/undo-history.ts";
import { boundedRequest } from "../controls/bounded-request.ts";
import {
  currentTasks,
  refreshTasks,
  settleTaskBatches,
  taskBatchWarning,
  TaskChangeError,
  type TaskBatchContext,
  type TaskBatchFailure,
} from "../controls/task-batches.ts";

export interface ArchiveContext extends TaskBatchContext {
  /** Opens a dialog in the current scope. */
  open(dialog: OpenDialogRequest): void;
  /** Closes the open task and returns to the task list. */
  leaveSelection(): void;
  /** Opens a task, as choosing it in the list does. */
  select(id: string): Promise<void>;
}

type ArchiveOutcome = ArchiveResult & { failure?: TaskBatchFailure };

const EMPTY: ArchiveOutcome = { task_ids: [], skipped: [] };

const STILL_STOPPING =
  "Could not confirm whether the tasks stopped and were archived. Check their status before trying again.";

function withArchiveTime(task: Task, at?: string): Task {
  if (at === task.archived_at) return task;
  const { archived_at: _archived, ...rest } = task;

  return at ? { ...rest, archived_at: at } : rest;
}

/** Archives tasks and remembers only confirmed changes for Undo and Redo. */
export class ArchiveActions {
  private pending?: { at?: string; rows: Map<string, Task> };

  constructor(private context: ArchiveContext) {}

  /** Keeps the latest service rows for rollback and for restoring a task the list omits. */
  settle(tasks: Task[]) {
    const change = this.pending;
    if (!change) return tasks;

    const listed = tasks.map((task) => {
      if (!change.rows.has(task.id)) return task;
      change.rows.set(task.id, task);

      return withArchiveTime(task, change.at);
    });

    return change.at ? listed : this.relist(listed, change.rows);
  }

  /** A pending restore can precede the first list that includes the task. */
  private relist(tasks: Task[], rows: Map<string, Task>) {
    const listed = new Set(tasks.map((task) => task.id));

    const missing = tasksInScope(
      [...rows.values()].filter((task) => !listed.has(task.id)),
      this.context.snapshot(),
    );

    if (!missing.length) return tasks;

    return [...tasks, ...missing.map((task) => withArchiveTime(task))].sort(
      (a, b) => b.created_at.localeCompare(a.created_at),
    );
  }

  /**
   * Archives tasks the user picked. When any has pending work, it asks first
   * in a dialog, which archives them once the user confirms.
   */
  archive(tasks: Task[]) {
    const unarchived = tasks.filter((task) => !task.archived_at);

    if (unarchived.every(archivable)) return this.setArchived(unarchived, true);

    this.context.open({ kind: "archive", tasks: unarchived });

    return Promise.resolve(EMPTY);
  }

  /**
   * Archives or unarchives tasks, leaving those already so. Archiving skips
   * tasks with pending work, unless `stop` stops that work first.
   */
  async setArchived(
    tasks: Task[],
    archived: boolean,
    stop = false,
  ): Promise<ArchiveOutcome> {
    const eligible = (task: Task) =>
      archived
        ? !task.archived_at && (stop || archivable(task))
        : task.archived_at;

    if (!tasks.some(eligible) || this.context.closed()) return EMPTY;

    let reversible: Task[] = [];
    let closed: string | undefined;

    const change = async (archive: boolean, stop = false) => {
      const before = this.context.snapshot();
      const { result, confirmed } = await this.apply(reversible, archive, stop);
      reversible = confirmed;
      if (this.context.closed()) return result;

      const state = this.context.snapshot();
      const sameScope = before.scopeVersion === state.scopeVersion;
      const includes = (id: string) => result.task_ids.includes(id);

      if (archive) {
        const open = before.selected;
        closed = undefined;

        if (open && includes(open) && sameScope && state.selected === open) {
          if (!state.browsing) closed = open;
          this.context.leaveSelection();
        }
      } else if (
        closed &&
        includes(closed) &&
        sameScope &&
        !state.selected &&
        !state.newTask &&
        state.previousTask === closed &&
        state.tasks.some((task) => task.id === closed)
      ) {
        // Selecting requests the restored task even when outside the loaded page.
        void this.context
          .select(closed)
          .catch((error) => this.context.report(error));

        return result;
      }

      // A successful stop already refreshes when its dialog closes.
      if (!stop || result.failure) refreshTasks(this.context);

      return result;
    };

    const replay = async (archive: boolean) => {
      const result = await change(archive);
      const warning = taskBatchWarning(result.skipped.length, result.failure);

      if (!result.task_ids.length) {
        throw new Error(warning || "No tasks could be changed.");
      }

      describe();

      return warning ? { warning } : undefined;
    };

    const entry: UndoEntry = {
      label: "",
      toast: true,
      undo: () => replay(!archived),
      redo: () => replay(archived),
    };

    const describe = () => {
      const verb = archived ? "Archived" : "Unarchived";
      const title = reversible.length === 1 && reversible[0]?.title;
      entry.label = `${verb} ${title ? quote(title) : `${reversible.length} tasks`}`;

      entry.items =
        reversible.length > 1
          ? reversible.map((task) => task.title)
          : undefined;

      return entry;
    };

    return this.context.undo.change(
      async () => {
        if (this.context.closed()) return EMPTY;

        reversible = currentTasks(tasks, this.context.snapshot().tasks).filter(
          eligible,
        );

        return reversible.length ? change(archived, stop) : EMPTY;
      },
      (result) => (result.task_ids.length ? describe() : undefined),
    );
  }

  /** Unarchives an archived task, and archives any other. */
  toggle(task: Task) {
    return task.archived_at
      ? this.setArchived([task], false)
      : this.archive([task]);
  }

  /** Keep the whole action pending until every batch has answered or timed out. */
  private async apply(tasks: Task[], archived: boolean, stop: boolean) {
    const at = archived ? new Date().toISOString() : undefined;
    const rows = new Map(tasks.map((task) => [task.id, task]));
    this.pending = { at, rows };
    this.context.patch({ tasks: this.settle(this.context.snapshot().tasks) });

    const { changed, failure } = await settleTaskBatches(
      [...rows.keys()],
      (batch) => {
        const call = () =>
          this.context.tool<ArchiveResult>("app_set_tasks_archived", {
            task_ids: batch,
            archived,
            ...(stop ? { stop } : {}),
          });

        if (!stop) return call();

        return boundedRequest(call, STILL_STOPPING, (_, result) => {
          if (result.ui_timed_out && result.outcome === "success") {
            refreshTasks(this.context);
          }
        });
      },
    );

    this.pending = undefined;
    this.context.invalidateListReads();
    const task_ids = changed.flatMap((result) => result.task_ids);
    const skipped = changed.flatMap((result) => result.skipped);
    const applied = new Set(task_ids);

    if (skipped.length || failure) {
      this.context.patch({
        tasks: this.context.snapshot().tasks.map((task) => {
          const previous = rows.get(task.id);

          return previous && !applied.has(task.id)
            ? withArchiveTime(task, previous.archived_at)
            : task;
        }),
      });
    }

    if (failure && !changed.length) {
      refreshTasks(this.context);
      throw new TaskChangeError(failure);
    }

    return {
      result: { task_ids, skipped, ...(failure ? { failure } : {}) },
      confirmed: [...rows.values()]
        .filter((task) => applied.has(task.id))
        .map((task) => withArchiveTime(task, at)),
    };
  }
}
