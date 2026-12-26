import {
  reorderPins,
  type PinResult,
  type TaskPin,
} from "../../../../core/shared/tasks/pins.ts";
import type { Task } from "../../../app/state/types.ts";
import { quote } from "../../../app/state/undo-history.ts";
import {
  settleTaskBatches,
  TASK_BATCH_LIMIT,
  taskBatchWarning,
  type TaskBatchContext,
  type TaskBatchFailure,
} from "../controls/task-batches.ts";
import { pinnedTasks, restorePins } from "./pin-order.ts";

export type PinOutcome = PinResult & { failure?: TaskBatchFailure };

/** A planned change: the tasks it changes, and the pins that apply and undo it. */
type PinPlan = { tasks: Task[]; redo: TaskPin[]; undo: TaskPin[] };

const EMPTY: PinOutcome = { task_ids: [], skipped: [] };

/** Names the changed tasks for the undo history. */
function pinLabel(verb: string, tasks: Task[]) {
  const title = tasks.length === 1 && tasks[0]?.title;

  return `${verb} ${title ? quote(title) : `${tasks.length} tasks`}`;
}

/** The pinned task IDs among `tasks`, from first to last. */
const pinOrder = (tasks: Task[]) => pinnedTasks(tasks).map((task) => task.id);

/** Numbers the listed tasks in `order` from 0, and unpins the others. */
function withPinOrder(tasks: Task[], order: string[]) {
  const positions = new Map(order.map((id, index) => [id, index]));

  return tasks.map((task) => {
    const position = positions.get(task.id);
    if (position === task.pin_position) return task;
    const { pin_position: _pinned, ...rest } = task;

    return position === undefined ? rest : { ...rest, pin_position: position };
  });
}

/**
 * Pins, moves and unpins tasks in the task list's Pinned group. Like
 * archiving, these show at once without making the panel busy, and the next
 * refresh corrects anything a failure leaves behind. Undo puts each task back
 * where it was.
 */
export class PinActions {
  // UndoHistory runs one change at a time, including undo and redo.
  private pending?: { pins: TaskPin[]; order: string[] };
  private settledWrites = 0;

  constructor(private context: TaskBatchContext) {}

  /** A view requested before the last write settled can still carry the old order. */
  get generation() {
    return this.settledWrites;
  }

  /** Applies the pending pin change to a fresh list and keeps its original order for rollback. */
  settle(tasks: Task[]) {
    const change = this.pending;
    if (!change) return tasks;
    change.order = pinOrder(tasks);

    return withPinOrder(tasks, reorderPins(change.order, change.pins));
  }

  /** Pins tasks above the other pinned tasks, in the order given, or unpins them. */
  setPinned(tasks: Task[], pin: boolean) {
    return this.change(pin ? "Pinned" : "Unpinned", !pin, (listed) => {
      const order = pinOrder(listed);

      // Earlier changes may have changed these tasks while this one waited.
      const changing = tasks
        .map((task) => listed.find((t) => t.id === task.id) ?? task)
        .filter((task) => order.includes(task.id) !== pin);

      const ids = changing.map((task) => task.id);
      const unpin = ids.map((task_id) => ({ task_id, pinned: false }));

      if (!pin) {
        return { tasks: changing, redo: unpin, undo: restorePins(order, ids) };
      }

      // Each goes before the first pinned task, so they keep their order.
      const top = ids.map((task_id) => ({
        task_id,
        pinned: true,
        before: order[0],
      }));

      return { tasks: changing, redo: top, undo: unpin };
    });
  }

  /** Moves a pinned task just before the pinned task `before`, or last. */
  move(task: Task, before?: string) {
    return this.change("Moved", false, (listed) => ({
      tasks: [listed.find((t) => t.id === task.id) ?? task],
      redo: [{ task_id: task.id, pinned: true, before }],
      undo: restorePins(pinOrder(listed), [task.id]),
    }));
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
      ({ planned, result }) => {
        if (!result.task_ids.length) return undefined;

        const changed = new Set(result.task_ids);
        const tasks = planned.tasks.filter((task) => changed.has(task.id));
        const undo = planned.undo.filter((pin) => changed.has(pin.task_id));
        const redo = planned.redo.filter((pin) => changed.has(pin.task_id));

        return {
          label: pinLabel(verb, tasks),
          items: tasks.length > 1 ? tasks.map((task) => task.title) : undefined,
          toast,
          undo: () => this.replay(undo),
          redo: () => this.replay(redo),
        };
      },
    );

    return result;
  }

  private async replay(pins: TaskPin[]) {
    const result = await this.apply(pins);
    const warning = taskBatchWarning(result.skipped.length, result.failure);

    if (!result.task_ids.length) {
      throw new Error(warning || "No tasks could be changed.");
    }

    return warning ? { warning } : undefined;
  }

  /** Shows the pins at once, then rolls back only changes the service didn't apply. */
  private async apply(pins: TaskPin[]): Promise<PinOutcome> {
    this.pending = { pins, order: [] };
    this.context.patch({ tasks: this.settle(this.context.snapshot().tasks) });

    const { changed, failure } = await settleTaskBatches(
      pins,
      TASK_BATCH_LIMIT,
      (batch) =>
        this.context.tool<PinResult>("app_set_task_pins", { pins: batch }),
    );

    const { order } = this.pending;
    this.pending = undefined;
    this.settledWrites++;

    const task_ids = changed.flatMap((result) => result.task_ids);
    const skipped = changed.flatMap((result) => result.skipped);

    if (failure || skipped.length) {
      const saved = new Set(task_ids);
      const applied = pins.filter((pin) => saved.has(pin.task_id));
      const { tasks } = this.context.snapshot();

      this.context.patch({
        tasks: withPinOrder(tasks, reorderPins(order, applied)),
      });
    }

    if (failure && !changed.length) throw failure.error;

    return { task_ids, skipped, ...(failure ? { failure } : {}) };
  }
}
