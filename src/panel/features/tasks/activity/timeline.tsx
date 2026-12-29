import { createContext, useContext, type ComponentProps } from "react";

import type { ActivityGroupState } from "../../../../core/shared/tasks/activity/activity-events.ts";

const ItemStatus = createContext<ActivityGroupState>("info");

type TimelineItemProps = ComponentProps<"article"> & {
  status?: ActivityGroupState;
  first: boolean;
  last: boolean;
};

/** The first and last markers bound the rail. */
export function TimelineItem({
  className,
  status = "info",
  first,
  last,
  ...props
}: TimelineItemProps) {
  return (
    <ItemStatus value={status}>
      <article
        {...props}
        className={className ? `timeline-item ${className}` : "timeline-item"}
        data-status={status}
        data-first={first || undefined}
        data-last={last || undefined}
      />
    </ItemStatus>
  );
}

export function TimelineDot({
  className,
  children,
}: Pick<ComponentProps<"span">, "className" | "children">) {
  return (
    <span
      className={className ? `timeline-dot ${className}` : "timeline-dot"}
      aria-hidden
      data-status={useContext(ItemStatus)}
    >
      {children}
    </span>
  );
}
