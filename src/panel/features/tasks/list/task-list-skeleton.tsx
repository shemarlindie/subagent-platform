import { useContext, useState } from "react";

import type { Filter } from "../../../app/state/types.ts";
import {
  LoadingSkeleton,
  SkeletonShape,
  SkeletonVisibilityContext,
} from "../../../shared/components/loading-skeleton/loading-skeleton.tsx";

type RowWidth = "wide" | "medium" | "short";

const GROUPS: RowWidth[][] = [
  ["wide", "medium"],
  ["short", "medium"],
];

type TaskListSkeletonProps = {
  grouped: boolean;
  filter: Filter | null;
  announce: boolean;
};

/** Keep the layout first shown, even if the scope resolves during the read. */
export function TaskListSkeleton(props: TaskListSkeletonProps) {
  const visible = useContext(SkeletonVisibilityContext)?.visible;
  const [shown, setShown] = useState<TaskListSkeletonProps>();
  if (visible && !shown) setShown(props);

  const { grouped, filter } = shown ?? props;
  const groups = grouped ? GROUPS : [GROUPS.flat()];
  // Needs attention is the first automatic filter. Other filters can mix
  // row heights, so start with just the title for those.
  const detail = filter === null || filter === "attention";

  return (
    <LoadingSkeleton
      label="Loading tasks"
      announce={props.announce}
      blockScroll
      className="task-list-skeleton"
    >
      {groups.map((widths, index) => (
        <div className="task-group" key={index}>
          {grouped && (
            <div className="task-group-header">
              <SkeletonShape
                className="task-list-skeleton-project"
                measureText="Project name"
              />
            </div>
          )}
          {widths.map((width, row) => (
            <SkeletonRow key={row} width={width} detail={detail} />
          ))}
        </div>
      ))}
    </LoadingSkeleton>
  );
}

type SkeletonRowProps = { width: RowWidth; detail: boolean };

function SkeletonRow({ width, detail }: SkeletonRowProps) {
  return (
    <div className="row">
      <SkeletonShape className="row-worker-icon" />
      <span className="row-title">
        <SkeletonShape
          className={`task-list-skeleton-title task-list-skeleton-title-${width}`}
          measureText="Task title"
        />
      </span>
      <SkeletonShape className="task-dot" />
      {detail && (
        <span className="row-attention">
          <SkeletonShape
            className="task-list-skeleton-detail"
            measureText="Question"
          />
        </span>
      )}
    </div>
  );
}
