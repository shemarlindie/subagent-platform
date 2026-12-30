import { useSnapshot } from "../../../app/state/controller-context.tsx";
import type { Task } from "../../../app/state/types.ts";
import { TaskStatusIcon } from "../list/task-status-icon.tsx";
import { statusTone } from "../list/task-status.ts";
import { chatStatus } from "./chat-model.ts";

type ChatWorkingProps = {
  task?: Task;
  feedback?: string;
};

/** Keep the activity line mounted even while idle or waiting for a message to send. */
export function ChatWorking({ task, feedback }: ChatWorkingProps) {
  const { events } = useSnapshot(["events"]);
  const status = chatStatus(task, events);
  const label = feedback ?? status?.label;

  return (
    <div className="chat-working" role="status" aria-atomic="true">
      {status && <TaskStatusIcon tone={statusTone(status.kind)} />}
      {label && (
        <span className="text-ellipsis" title={label}>
          {label}
        </span>
      )}
    </div>
  );
}
