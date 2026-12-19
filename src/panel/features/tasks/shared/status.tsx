import {
  rowStatus,
  statusLabel,
} from "../../../../core/shared/tasks/task-status.ts";
import type { Task } from "../../../app/state/types.ts";
import { MotionContent } from "../../../shared/components/motion/motion-content.tsx";
import { TaskStatusIcon } from "../list/task-status-icon.tsx";

interface TaskStatusProps {
  task: Task;
}

export function TaskStatus({ task }: TaskStatusProps) {
  const label = statusLabel(task);
  const presentation = rowStatus(task);

  return (
    <>
      <TaskStatusIcon
        kind={presentation.kind}
        label={presentation.label}
        decorative
      />
      <MotionContent changeKey={label}>{label}</MotionContent>
    </>
  );
}
