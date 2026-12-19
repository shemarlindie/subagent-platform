import { memo } from "react";

import type { StatusTone } from "./task-status.ts";

interface TaskStatusIconProps {
  tone: StatusTone;
  /** Omit when nearby text already names the status. */
  label?: string;
}

/** Memoized, so Chat's status line stays still while a reply streams. */
export const TaskStatusIcon = memo(function TaskStatusIcon({
  tone,
  label,
}: TaskStatusIconProps) {
  return (
    <span
      className="row-status-icon dot"
      data-tone={tone}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={!label || undefined}
      title={label}
    />
  );
});
