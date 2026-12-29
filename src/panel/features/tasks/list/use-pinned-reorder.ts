import { useController } from "../../../app/state/controller-context.tsx";
import type { Task } from "../../../app/state/types.ts";
import { useRowReorder } from "../shared/use-row-reorder.ts";

export type { RowReorder } from "../shared/use-row-reorder.ts";

export function usePinnedReorder(tasks: Task[], enabled: boolean) {
  const controller = useController();

  /**
   * Moves a task to `index` among the other rows, resolving whether it moved.
   * Search can hide pinned tasks, so it goes before a shown row, or last.
   */
  const move = async (task: Task, index: number) => {
    const others = tasks.filter((t) => t.id !== task.id);

    const result = await controller.taskActions.pins.move(
      task,
      others[index]?.id,
    );

    return result.task_ids.length > 0;
  };

  const { row, group } = useRowReorder(tasks, move);

  return {
    row: (task: Task, index: number) =>
      enabled && tasks.length > 1 ? row(task, index, task.title) : undefined,
    group,
  };
}
