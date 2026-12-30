import { eventPayload } from "../../events/payload.ts";
import type { Event } from "../../events/types.ts";
import { asString } from "../../providers/activity/content-text.ts";
import type { ActivityPresentation } from "../../providers/activity/presentation-contract.ts";
import {
  activityFailed,
  activityKind,
  childLabel,
  eventRowTitle,
  eventSummary,
  failureSummary,
  isQuiet,
  lastEvent,
  statusTitle,
  thinkingSignal,
  toolTitle,
  type ActivityGroup,
  type ActivityGroupState,
} from "./activity-events.ts";
import { compareActivityTime, TURN_CLOSING_EVENTS } from "./activity-tail.ts";

const boundaries = new Set([
  ...TURN_CLOSING_EVENTS,
  "task.turn_ended",
  "agent.completed",
  "task.started",
]);

/**
 * Startup, ordinary Claude status changes and Claude's info lines keep their
 * own status rows, since a merged row shows only its latest title.
 */
function ownsStatusRow(e: Event) {
  const kind = activityKind(e);

  return (
    boundaries.has(kind) ||
    kind === "agent.started" ||
    kind === "informational" ||
    (kind === "status" && !thinkingSignal(e))
  );
}

function updateOperation(group: ActivityGroup, e: Event, failed: boolean) {
  const operation = e.presentation?.operation;
  const previousSummary = group.summary;
  if (group.kind === "tool") Object.assign(group, toolTitle(group.events));
  else group.summary = operation?.summary ?? group.summary;

  if (failed) {
    group.state = "failed";

    group.summary =
      e.presentation?.summary ?? failureSummary(e) ?? "Operation failed";
  } else if (group.state === "failed") {
    // Late progress must not erase a failure.
    group.summary = previousSummary;
  } else if (operation?.stopped) {
    group.state = "info";
    const reason = operation.summary;

    const cancelled =
      e.view.kind === "opaque" && e.view.data.outcome === "cancelled";

    group.summary = [cancelled ? "Cancelled" : "Stopped", reason]
      .filter(Boolean)
      .join(" · ");
  } else if (e.type === "tool.completed" || operation?.completed) {
    group.state = "completed";
  }
}

function toolId(e: Event) {
  if (e.type.startsWith("tool.")) {
    return (
      eventPayload(e, "tool.started")?.id ??
      eventPayload(e, "tool.completed")?.id ??
      (e.view.kind === "opaque" ? asString(e.view.data.id) : undefined)
    );
  }

  const operation = e.presentation?.operation;

  return operation?.kind === "tool"
    ? operation.id.replace(/^tool:/, "")
    : undefined;
}

// These rows have content or actions of their own, even when summaries match.
const separate = new Set([
  ...boundaries,
  "assistant",
  "user",
  "agent.input_required",
  "agent.input_submitted",
  "agent.plan",
]);

function repeats(
  previous: ActivityGroup,
  e: Event,
  key: string,
  summary?: string,
) {
  const first = previous.events[0];

  return (
    !separate.has(key) &&
    previous.state !== "failed" &&
    first.task_id === e.task_id &&
    activityKind(first) === key &&
    first.presentation?.title === e.presentation?.title &&
    eventPayload(first, "task.instruction")?.from ===
      eventPayload(e, "task.instruction")?.from &&
    (thinkingSignal(e) ||
      (summary !== undefined && previous.summary === summary))
  );
}

/**
 * When a thinking row started and ended, in epoch ms. A row that ends on a
 * thinking signal lasts until the task's next event (housekeeping events may
 * precede the first signal, so it starts there); `end: null` means nothing has
 * followed yet, so the caller decides whether it is still going. Other rows
 * have no span.
 */
export function thinkingSpan(
  group: ActivityGroup,
  events: Event[],
): { start: number; end: number | null } | undefined {
  const firstSignal = group.events.find(thinkingSignal);
  const last = lastEvent(group.events);

  if (!firstSignal) return undefined;
  const start = Date.parse(firstSignal.timestamp);

  if (thinkingSignal(last) && group.kind !== "message") {
    let next: Event | undefined;

    for (const e of events) {
      if (
        e.task_id === last.task_id &&
        e.id > last.id &&
        (!next || e.id < next.id)
      ) {
        next = e;
      }
    }

    return { start, end: next ? Date.parse(next.timestamp) : null };
  }

  // A message that absorbed its thinking marker spans marker to message.
  if (group.kind === "message") {
    return { start, end: Date.parse(last.timestamp) };
  }

  return undefined;
}

/** Place a grouped operation at its start even when a later update changes its state. */
export function activityRows(events: Event[], codex: boolean) {
  const rows = groupActivity(events).map((group) => {
    const first = group.events[0];
    const last = lastEvent(group.events);
    const operation = group.kind === "tool" || group.kind === "operation";
    const anchor = operation ? first : last;

    const nativeStart =
      operation && eventPayload(last, "tool.completed")?.started_at;

    const timestamp = codex
      ? nativeStart || anchor.occurred_at || anchor.timestamp
      : first.timestamp;

    return { group, id: anchor.id, timestamp };
  });

  return rows.sort(codex ? compareActivityTime : (a, b) => a.id - b.id);
}

/** Presentation only: every event remains in exactly one inspectable group. */
export function groupActivity(events: Event[]): ActivityGroup[] {
  const groups: ActivityGroup[] = [];
  const operations = new Map<string, ActivityGroup>();
  const messages = new Map<string, ActivityGroup>();
  const streams = new Map<string, ActivityGroup>();
  // A turn's result row, by task, until the service records the reply that repeats it.
  const completedTurns = new Map<string, ActivityGroup>();
  // A command's output row, by task, until the reply that repeats it.
  const commandOutputs = new Map<string, ActivityGroup>();

  const add = (
    event: Event,
    kind: ActivityGroup["kind"],
    title: string,
    state: ActivityGroupState = "info",
  ) => {
    const group: ActivityGroup = {
      id: `activity-${event.task_id}-${event.id}`,
      kind,
      title,
      state,
      events: [event],
    };

    groups.push(group);

    return group;
  };

  // Merge inspectable events in delivery order and keep the destination row in place.
  function absorb(destination: ActivityGroup, source: ActivityGroup) {
    groups.splice(groups.indexOf(source), 1);
    destination.events.push(...source.events);
    destination.events.sort((a, b) => a.id - b.id);
  }

  function closeTurn(task: string, kind: string) {
    // Command output can precede agent.completed. Its reply follows that event.
    if (kind !== "agent.completed") commandOutputs.delete(task);
    completedTurns.delete(task);
    const workerEnded = TURN_CLOSING_EVENTS.includes(kind);

    for (const map of [operations, streams, messages]) {
      for (const [id, group] of map) {
        if (group.events[0].task_id !== task) continue;
        // A child's tool may finish after a follow-up starts on the same worker.
        if (group.childAgent && !workerEnded) continue;
        if (group.state === "running") group.state = "info";
        map.delete(id);
      }
    }
  }

  function operationRow(e: Event, failed: boolean) {
    const operation = e.presentation?.operation;
    const tool = toolId(e);
    if (!tool && !operation) return false;

    const id = tool
      ? `tool:${e.task_id}:${tool}`
      : `${e.task_id}:${operation?.id}`;

    let group = operations.get(id);

    if (!group || e.type === "tool.started" || operation?.started) {
      group = add(
        e,
        tool ? "tool" : "operation",
        operation?.title ?? "Tool",
        "running",
      );

      operations.set(id, group);
    } else {
      group.events.push(e);
    }

    updateOperation(group, e, failed);

    return true;
  }

  function streamRow(
    e: Event,
    stream: NonNullable<ActivityPresentation["stream"]>,
  ) {
    const parent = `${e.task_id}:${stream.id}`;
    let group = streams.get(parent);

    if (!group || stream.started) {
      group = add(e, "stream", "Responding", "running");
      streams.set(parent, group);

      if (stream.messageId) {
        messages.set(`${e.task_id}:${stream.messageId}`, group);
      }
    } else {
      group.events.push(e);
    }

    if (stream.completed) {
      group.state = "completed";
      streams.delete(parent);
    }
  }

  function messageRow(e: Event, previous?: ActivityGroup) {
    const message =
      eventPayload(e, "agent.message") ?? eventPayload(e, "agent.content");

    const childAgent = childLabel(message?.agent_origin);
    const author = message?.role === "user" ? "You" : "Assistant";
    const title = childAgent ? "Message" : author;
    const nativeId = e.presentation?.messageId;
    const id = nativeId ? `${e.task_id}:${nativeId}` : undefined;
    let group = id && messages.get(id);

    if (group) {
      group.events.push(e);
      group.kind = "message";
      group.state = "completed";
      group.title = title;
    } else {
      group = add(e, "message", title, "completed");
      if (id) messages.set(id, group);
    }

    group.childAgent ??= childAgent;

    // Keep the preceding marker inspectable inside the message's own thinking disclosure.
    if (
      message?.role !== "user" &&
      e.presentation?.hasThinking &&
      previous?.events[0].task_id === e.task_id &&
      previous.events.every(thinkingSignal)
    ) {
      absorb(group, previous);
    }
  }

  function statusRow(e: Event, previous?: ActivityGroup) {
    const first = previous?.events[0];

    if (
      previous?.kind === "status" &&
      first &&
      first.task_id === e.task_id &&
      !ownsStatusRow(first) &&
      !ownsStatusRow(e) &&
      thinkingSignal(e) === thinkingSignal(first) &&
      (activityKind(e) === "rate_limit_event") ===
        (activityKind(first) === "rate_limit_event")
    ) {
      previous.events.push(e);
      previous.title = statusTitle(e);

      return previous;
    }

    return add(e, "status", statusTitle(e));
  }

  function eventRow(
    e: Event,
    key: string,
    failed: boolean,
    previous?: ActivityGroup,
  ) {
    const summary = eventSummary(e, failed);
    const title = eventRowTitle(e, key, failed);

    if (
      !failed &&
      previous?.kind === "event" &&
      repeats(previous, e, key, summary)
    ) {
      previous.events.push(e);

      previous.title = thinkingSignal(e)
        ? "Thinking…"
        : `${title} · ${previous.events.length} events`;

      return previous;
    }

    const state = e.presentation?.warning ? "warning" : "info";

    const group = add(e, "event", title, failed ? "failed" : state);

    group.summary = summary;

    if (e.type === "agent.completed" && !failed) {
      completedTurns.set(e.task_id, group);
    }

    if (key === "local_command_output") commandOutputs.set(e.task_id, group);

    const reply = eventPayload(e, "agent.reply");

    if (reply) {
      const completed = completedTurns.get(e.task_id);
      const output = commandOutputs.get(e.task_id);
      completedTurns.delete(e.task_id);
      commandOutputs.delete(e.task_id);
      if (completed?.summary === reply.text) completed.summary = undefined;
      if (output?.summary?.trim() === reply.text.trim()) absorb(group, output);
    }

    return group;
  }

  let adjacent: ActivityGroup | undefined;

  for (const e of events.toSorted((a, b) => a.id - b.id)) {
    const key = activityKind(e);
    const failed = activityFailed(e);
    const previous = adjacent;
    // Even an update to a previous operation interrupts consecutive rows.
    adjacent = undefined;
    if (boundaries.has(key)) closeTurn(e.task_id, key);
    if (operationRow(e, failed)) continue;

    if (e.presentation?.stream) {
      streamRow(e, e.presentation.stream);
    } else if (
      !failed &&
      (e.type === "agent.message" || e.type === "agent.content")
    ) {
      messageRow(e, previous);
    } else if (!failed && isQuiet(e)) {
      adjacent = statusRow(e, previous);
    } else {
      adjacent = eventRow(e, key, failed, previous);
    }
  }

  return groups;
}
