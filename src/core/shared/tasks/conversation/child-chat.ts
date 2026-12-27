import { childAgentName } from "../../events/child-agent.ts";
import { eventPayload } from "../../events/payload.ts";
import type { Event } from "../../events/types.ts";
import { lastEvent, toolTitle } from "../activity/activity-events.ts";
import { activityRows } from "../activity/activity-timeline.ts";

export type ChildRow = {
  id: number;
  kind: "tool" | "reasoning" | "message" | "result";
  text: string;
  /** A failed tool call need not fail the child. */
  failed?: boolean;
  outcome?: "failed" | "interrupted";
};

/** One disclosure anchored at its first delivery, updated through event_id. */
export type ChatChild = {
  kind: "child";
  id: string;
  event_id: number;
  turn: number;
  name: string;
  /** Placement of the launch line and the launch time reported by Codex. */
  start?: { event_id: number; timestamp: string };
  /** First delivery of the current terminal marker, for placement in Chat history. */
  ended_event_id?: number;
  lifecycle?: "started" | "completed" | "interrupted";
  /** The current terminal marker reports an error. */
  failed?: boolean;
  /** Index of the latest message or result in the current native turn. */
  latest_message_index?: number;
  rows: ChildRow[];
};

type ChildHistory = {
  thread: string;
  turn: number;
  events: [Event, ...Event[]];
};

function childTool(event: Event) {
  return (
    eventPayload(event, "tool.started") ?? eventPayload(event, "tool.completed")
  );
}

/** A recovered launch goes before an already visible finish and keeps its native time. */
function childStart(events: Event[]): ChatChild["start"] {
  let firstMarker: number | undefined;

  for (const event of events) {
    const marker = childTool(event)?.child_lifecycle;
    if (!marker) continue;
    firstMarker ??= event.id;

    if (marker.kind === "started") {
      return {
        event_id: firstMarker,
        timestamp:
          eventPayload(event, "tool.completed")?.started_at ??
          event.occurred_at ??
          event.timestamp,
      };
    }
  }

  return undefined;
}

type ActivityRow = ReturnType<typeof activityRows>[number];

function toolRow({ group, id }: ActivityRow): ChildRow | undefined {
  const finish = eventPayload(lastEvent(group.events), "tool.completed");

  if (finish?.reasoning_summary) {
    return typeof finish.content === "string"
      ? { id, kind: "reasoning", text: finish.content }
      : undefined;
  }

  // A failed Activity row replaces the command with its error summary.
  const { title, summary } = toolTitle(group.events);

  return {
    id,
    kind: "tool",
    text: [title, summary].filter(Boolean).join(" · "),
    ...(group.state === "failed" && { failed: true }),
  };
}

/** Claude's finish marker retains its own outcome even when the child resumes. */
function finishRow(
  { group, id }: ActivityRow,
  kind: "completed" | "interrupted",
) {
  const finish = eventPayload(lastEvent(group.events), "tool.completed");
  if (typeof finish?.content !== "string") return undefined;

  const result: ChildRow = { id, kind: "result", text: finish.content };
  if (group.state === "failed") result.outcome = "failed";
  else if (kind === "interrupted") result.outcome = "interrupted";

  return result;
}

function childItem(
  { thread, turn, events }: ChildHistory,
  codex: boolean,
): ChatChild {
  let name: string | undefined;
  let assignment: string | undefined;
  let outcome: Pick<ChatChild, "lifecycle" | "failed" | "ended_event_id"> = {};
  let latestMessage: number | undefined;
  let nativeTurn: string | undefined;
  const rows: ChildRow[] = [];

  // Pair tool events and order them as Activity does.
  for (const row of activityRows(events, codex)) {
    const { group, id } = row;
    const first = group.events[0];
    const tool = childTool(first);
    const marker = tool?.child_lifecycle;

    if (marker) {
      name = marker.name ?? name;

      if (marker.kind === "started") {
        outcome = { lifecycle: "started" };
        assignment = group.summary ?? assignment;
        continue;
      }

      outcome = {
        lifecycle: marker.kind,
        ended_event_id: id,
        ...(group.state === "failed" && { failed: true }),
      };

      const result = finishRow(row, marker.kind);

      if (result) {
        latestMessage = rows.length;
        rows.push(result);
      }

      continue;
    }

    const message = eventPayload(first, "agent.message");
    const origin = tool?.agent_origin ?? message?.agent_origin;
    if (!origin) continue;

    // A follow-up can reuse the thread without a second launch marker.
    if (nativeTurn && nativeTurn !== origin.turn_id) {
      outcome = {};
      latestMessage = undefined;
    }

    nativeTurn = origin.turn_id;
    name ??= origin.name;

    if (message) {
      latestMessage = rows.length;

      rows.push({
        id,
        kind: message.phase === "final_answer" ? "result" : "message",
        text: message.text,
      });
    } else {
      const action = toolRow(row);
      if (action) rows.push(action);
    }
  }

  return {
    kind: "child",
    id: `child_${turn}_${thread}`,
    turn,
    event_id: lastEvent(events).id,
    name: childAgentName(thread, assignment || name),
    ...outcome,
    start: childStart(events),
    latest_message_index: latestMessage,
    rows,
  };
}

/**
 * Group by service turn and native thread before ordering events inside each
 * child. Codex rows follow native time and Claude rows delivery order.
 */
export function childChatItems(events: Event[], codex: boolean) {
  const items = new Map<number, ChatChild>();
  const children = new Map<string, ChildHistory>();
  let turn = 1;

  for (const event of events) {
    const started = eventPayload(event, "task.started");

    if (started) {
      turn = started.turn;
      continue;
    }

    const tool = childTool(event);

    const payload = tool ?? eventPayload(event, "agent.message");

    const thread =
      tool?.child_lifecycle?.thread_id ?? payload?.agent_origin?.thread_id;

    if (!thread) continue;
    const serviceTurn = payload?.service_turn ?? turn;
    const key = `child_${serviceTurn}_${thread}`;
    const child = children.get(key);
    if (child) child.events.push(event);
    else children.set(key, { thread, turn: serviceTurn, events: [event] });
  }

  for (const child of children.values()) {
    items.set(child.events[0].id, childItem(child, codex));
  }

  return items;
}
