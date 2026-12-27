import type { Task } from "../../../app/state/types.ts";
import { SkeletonShape } from "../../../shared/components/loading-skeleton/loading-skeleton.tsx";
import { taskMeta } from "./task-facts.ts";

/** Use the same text to measure the placeholder and display the task's project and cost limit. */
export function TaskDetailsMeta({
  task,
  loading,
}: {
  task?: Task;
  loading?: boolean;
}) {
  const values = taskMeta(task);

  return (
    <div className="meta">
      {Object.entries(values).map(([key, text]) => (
        <span key={key}>
          {loading ? (
            <SkeletonShape
              className={`task-details-skeleton-meta-${key}`}
              measureText={text}
            />
          ) : (
            text
          )}
        </span>
      ))}
    </div>
  );
}
