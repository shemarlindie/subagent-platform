import type { ChildLifecycle } from "../../../../core/shared/events/child-agent.ts";
import type { ChildRow } from "../../../../core/shared/tasks/conversation/child-chat.ts";

/** Chat and Activity use the interrupted icon for failed children. */
export const childLifecycleIcons = {
  started: "child-agent",
  completed: "child-agent-finished",
  interrupted: "child-agent-interrupted",
} as const satisfies Record<ChildLifecycle["kind"], string>;

const markers = {
  message: { name: "message", label: "Message" },
  tool: { name: "wrench", label: "Tool" },
  reasoning: { name: "brain", label: "Reasoning" },
  result: { name: "flag-checkered", label: "Result" },
  failed: { name: "flag-failed", label: "Failed result" },
  interrupted: { name: "pause", label: "Interrupted" },
} as const;

/** Mark the first row of each run without merging the messages themselves. */
export function childHistoryMarker(row: ChildRow, previous?: ChildRow) {
  const kind = row.outcome ?? row.kind;

  return kind === (previous?.outcome ?? previous?.kind)
    ? undefined
    : markers[kind];
}
