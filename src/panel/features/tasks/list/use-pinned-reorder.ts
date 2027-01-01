import { useController } from "../../../app/state/controller-context.tsx";
import type { Task } from "../../../app/state/types.ts";
import { useRowReorder } from "../shared/use-row-reorder.ts";

export function usePinnedReorder(tasks: Task[], enabled: boolean) {
  const controller = useController();

  /**
   * Moves a task to the row at `index`, resolving whether it moved. Search can
   * hide pinned tasks, so it takes that row's place among all the pins.
   */
  const move = async (task: Task, index: number) => {
    const result = await controller.taskActions.pins.move(
      task.id,
      tasks[index]?.pin_position ?? index,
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
