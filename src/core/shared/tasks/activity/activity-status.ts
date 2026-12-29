import type { Event } from "../../events/types.ts";
import { activityPresentation } from "../../providers/activity/presentation.ts";
import {
  activityFailed,
  activityKind,
  lastEvent,
  statusTitle,
  thinking,
  thinkingSignal,
  type ActivityState,
} from "./activity-events.ts";
import { TURN_CLOSING_EVENTS } from "./activity-tail.ts";
import { groupActivity } from "./activity-timeline.ts";

// The task can resume while its event tail still ends at the previous turn.
const working = new Set([
  ...TURN_CLOSING_EVENTS,
  "agent.input_submitted",
  "task.started",
  "agent.turn_started",
]);

type Status = { text: string; state: ActivityState };

function eventStatus(latest: Event): Status {
  const kind = activityKind(latest);

  if (working.has(kind)) return { text: "Working", state: "running" };

  // A provider failure can arrive before the host persists its terminal task state.
  if (activityFailed(latest)) {
    return {
      text: kind === "status" ? statusTitle(latest) : "Failed",
      state: "failed",
    };
  }

  if (kind === "agent.completed") {
    return { text: "Finishing up", state: "running" };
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
      working.has(kind) ||
      kind === "agent.completed" ||
      thinking.has(kind) ||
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
