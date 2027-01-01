import type { PinResult, TaskPin } from "../../../../core/shared/tasks/pins.ts";
import type { Task } from "../../../app/state/types.ts";
import {
  currentTasks,
  settleTaskBatches,
  taskBatchEntry,
  TaskChangeError,
  type TaskBatchContext,
  type TaskBatchFailure,
} from "../controls/task-batches.ts";
import {
  isPinned,
  pinOrder,
  restorePins,
  withPinChanges,
} from "./pin-order.ts";

type PinOutcome = PinResult & { failure?: TaskBatchFailure };

/** A planned change: the tasks it changes, and the pins that apply and undo it. */
type PinPlan = { tasks: Task[]; redo: TaskPin[]; undo: TaskPin[] };

const EMPTY: PinOutcome = { task_ids: [], skipped: [] };

/** Shows pin changes immediately and records the order to restore on undo. */
export class PinActions {
  // UndoHistory runs one change at a time, including undo and redo.
  private pending?: { pins: TaskPin[]; order: string[] };

  constructor(private context: TaskBatchContext) {}

  /** Applies the pending pin change to a fresh list and keeps its original order for rollback. */
  settle(tasks: Task[]) {
    const change = this.pending;
    if (!change) return tasks;
    change.order = pinOrder(tasks);

    return withPinChanges(tasks, change.order, change.pins);
  }

  /** Pins tasks above the other pinned tasks, in the order given, or unpins them. */
  setPinned(tasks: Task[], pin: boolean) {
    return this.change(pin ? "Pinned" : "Unpinned", !pin, (listed) => {
      const order = pinOrder(listed);

      const changing = currentTasks(tasks, listed).filter(
        (task) => order.includes(task.id) !== pin,
      );

      const ids = changing.map((task) => task.id);
      const unpin = ids.map((task_id) => ({ task_id, pinned: false }));

      if (!pin) {
        return { tasks: changing, redo: unpin, undo: restorePins(order, ids) };
      }

      // Each goes before the first pinned task, so they keep their order.
      const top = ids.map((task_id) => ({
        task_id,
        pinned: true,
        before: order[0] ?? null,
      }));

      return { tasks: changing, redo: top, undo: unpin };
    });
  }

  /** Moves a pinned task just before the pinned task `before`, or last. */
  move(id: string, before: string | null = null) {
    return this.change("Moved", false, (listed) => {
      // An earlier pin may have rolled back while the move was queued.
      const tasks = listed.filter((task) => task.id === id && isPinned(task));

      return {
        tasks,
        redo: tasks.map(({ id }) => ({ task_id: id, pinned: true, before })),
        undo: restorePins(pinOrder(listed), [id]),
      };
    });
  }

  /** Runs the change in order and records only the tasks the service changed. */
  private async change(
    verb: string,
    toast: boolean,
    plan: (listed: Task[]) => PinPlan,
  ): Promise<PinOutcome> {
    if (this.context.closed()) return EMPTY;

    const { result } = await this.context.undo.change(
      async () => {
        const planned = plan(this.context.snapshot().tasks);

        const result = planned.redo.length
          ? await this.apply(planned.redo)
          : EMPTY;

        return { planned, result };
      },
      ({ planned: { tasks, undo, redo }, result }) => {
        const changed = new Set(result.task_ids);

        const confirmed = tasks
          .filter((task) => changed.has(task.id))
          .map(({ id, title }) => ({ id, title }));

        const replay = async (tasks: typeof confirmed, pins: TaskPin[]) => {
          const ids = new Set(tasks.map((task) => task.id));

          const result = await this.apply(
            pins.filter((pin) => ids.has(pin.task_id)),
          );

          const saved = new Set(result.task_ids);

          return {
            ...result,
            changed: tasks.filter((task) => saved.has(task.id)),
          };
        };

        return taskBatchEntry(
          confirmed,
          (target) => `${verb} ${target}`,
          (tasks) => replay(tasks, undo),
          (tasks) => replay(tasks, redo),
          toast,
        );
      },
    );

    return result;
  }

  /** Shows the pins at once, then rolls back only changes the service didn't apply. */
  private async apply(pins: TaskPin[]): Promise<PinOutcome> {
    this.pending = { pins, order: [] };
    this.context.patch({ tasks: this.settle(this.context.snapshot().tasks) });

    const { changed, failure } = await settleTaskBatches(pins, (batch) =>
      this.context.tool<PinResult>("set_task_pins", { pins: batch }),
    );

    const { order } = this.pending;
    this.pending = undefined;
    this.context.invalidateListReads();

    const task_ids = changed.flatMap((result) => result.task_ids);

    if (task_ids.length !== pins.length) {
      const saved = new Set(task_ids);
      const applied = pins.filter((pin) => saved.has(pin.task_id));
      const { tasks } = this.context.snapshot();

      this.context.patch({ tasks: withPinChanges(tasks, order, applied) });
    }

    if (failure && !changed.length) throw new TaskChangeError(failure);

    return {
      task_ids,
      skipped: changed.flatMap((result) => result.skipped),
      ...(failure ? { failure } : {}),
    };
  }
}
