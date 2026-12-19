import {
  rowStatus,
  statusLabel,
} from "../../../../core/shared/tasks/task-status.ts";
import type { Task } from "../../../app/state/types.ts";
import { MotionContent } from "../../../shared/components/motion/motion-content.tsx";
import { TaskStatusIcon } from "../list/task-status-icon.tsx";
import { statusTone } from "../list/task-status.ts";

interface TaskStatusProps {
  task: Task;
}

export function TaskStatus({ task }: TaskStatusProps) {
  const label = statusLabel(task);
  const tone = statusTone(rowStatus(task).kind, task.unread);

  return (
    <>
      {tone !== "quiet" && <TaskStatusIcon tone={tone} />}
      <MotionContent changeKey={label}>{label}</MotionContent>
    </>
  );
}
