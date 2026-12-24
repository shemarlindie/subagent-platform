import { busyStatuses } from "./model.ts";
import { rowStatus, type TaskStatusFields } from "./task-status.ts";

export type PreviewTarget = {
  conversation_id: string;
  hash?: string;
};

/** Only the fields needed to show a task and follow its turn. */
export function taskPreview(
  task: TaskStatusFields & {
    id: string;
    title: string;
    unread?: boolean;
    /** ID of the newest event that marks the task unread. */
    last_activity?: number;
  },
) {
  return {
    id: task.id,
    title: task.title,
    ...rowStatus(task),
    ...(task.unread && { unread: true, last_activity: task.last_activity }),
    ...(busyStatuses.includes(task.status) && { busy: true }),
  };
}

export type PreviewTask = ReturnType<typeof taskPreview>;
export type TaskPreviews = { hash: string; tasks: PreviewTask[] };
