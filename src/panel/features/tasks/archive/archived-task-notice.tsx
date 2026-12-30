import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import type { Task } from "../../../app/state/types.ts";
import { Button } from "../../../shared/components/button/button.tsx";
import { Notice } from "../../../shared/components/notice/notice.tsx";
import { formatShortDateTime } from "../../../shared/utils/user-date-time.ts";

export function ArchivedTaskNotice({ task }: { task: Task }) {
  const controller = useController();
  const host = useSnapshot((state) => state.host);
  const archivedAt = task.archived_at;

  if (!archivedAt) return null;

  return (
    <Notice
      className="notice-compact"
      tone="info"
      icon="archive"
      message="Archived"
      metadata={
        <time className="archived-at" dateTime={archivedAt}>
          {formatShortDateTime(archivedAt, host)}
        </time>
      }
      inlineAction={
        <Button
          className="card-action"
          onClick={() =>
            controller.run(() => controller.taskActions.archive.toggle(task))
          }
        >
          Unarchive
        </Button>
      }
    />
  );
}
