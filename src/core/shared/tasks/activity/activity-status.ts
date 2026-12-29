import type { Event } from "../../events/types.ts";
import { activityPresentation } from "../../providers/activity/presentation.ts";
import { fieldLabel } from "../../text.ts";
import {
  activityFailed,
  activityKind,
  lastEvent,
  statusTitle,
  thinking,
  thinkingSignal,
  type ActivityState,
} from "./activity-events.ts";
import { groupActivity } from "./activity-timeline.ts";

const statusEvents = new Set([
  "task.failed",
  "task.completed",
  "task.interrupted",
  "agent.completed",
  "agent.input_submitted",
  "task.started",
  "agent.turn_started",
  ...thinking,
]);

type Status = { text: string; state: ActivityState };

function eventStatus(latest: Event): Status {
  const kind = activityKind(latest);

  // A provider failure can arrive before the host persists its terminal task state.
  if (kind === "task.failed" || activityFailed(latest)) {
    return {
      text: kind === "status" ? statusTitle(latest) : "Failed",
      state: "failed",
    };
  }

  if (kind === "agent.completed") {
    return { text: "Finishing up", state: "running" };
  }

  if (
    ["task.started", "agent.turn_started", "agent.input_submitted"].includes(
      kind,
    )
  ) {
    return { text: "Working", state: "running" };
  }

  if (kind.startsWith("task.")) {
    return {
      text: fieldLabel(kind.slice(5)),
      state: kind === "task.completed" ? "completed" : "info",
    };
  }

  const presentation = activityPresentation(latest);

  if (presentation.statusState === "completed") {
    return { text: "Finishing up", state: "info" };
  }

  return {
    text: statusTitle(latest),
    state: presentation.statusState ?? "running",
  };
}

/** Live activity for a running task. The task itself owns waiting and terminal states. */
export function currentActivityStatus(events: Event[]): Status {
  const sorted = events.toSorted((a, b) => a.id - b.id);
  const groups = groupActivity(sorted);

  const active = groups
    .filter((g) => g.state === "running")
    .sort((a, b) => lastEvent(a.events).id - lastEvent(b.events).id)
    .at(-1);

  const latest = sorted.findLast((e) => {
    const kind = activityKind(e);
    // Withdrawn requests can remain in the tail without a matching submission.
    if (kind === "agent.input_required") return false;
    // Routine thinking updates must not hide live work or an earlier status change.
    if (active && thinkingSignal(e)) return false;

    const presentation = activityPresentation(e);

    return (
      statusEvents.has(kind) ||
      (presentation.liveStatus ?? !!presentation.statusTitle)
    );
  });

  if (latest && (!active || latest.id > lastEvent(active.events).id)) {
    return eventStatus(latest);
  }

  if (active) {
    return {
      text:
        active.kind === "tool"
          ? `Running ${[active.title, active.childAgent, active.summary].filter(Boolean).join(" · ")}`
          : active.title,
      state: "running",
    };
  }

  return {
    text: events.length ? "Working" : "Waiting for worker activity",
    state: "running",
  };
}
