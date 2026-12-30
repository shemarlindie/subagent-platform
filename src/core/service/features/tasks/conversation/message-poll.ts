import type { Event } from "../../../../shared/events/types.ts";
import { toWindowsPath } from "../../../../shared/filesystem/wsl-paths.ts";
import {
  conversation,
  showsTurnFiles,
  type ConversationEntry,
} from "../../../../shared/tasks/conversation/messages.ts";
import { turnResults } from "../../../../shared/tasks/conversation/turn-results.ts";
import { busyStatuses } from "../../../../shared/tasks/model.ts";
import { planSummary } from "../../../../shared/tasks/plan.ts";
import { wslPaths } from "../../../platform/wsl/windows-host.ts";
import { attachTurnChanges } from "../../changes/turn-files.ts";
import type { Visuals } from "../../visuals/visuals.ts";
import { pendingResponse } from "../input/pending-response.ts";
import type { Control } from "../runtime/control.ts";
import type { Store } from "../storage/store.ts";
import { waitForChange } from "./updates.ts";

/** The longest a parent's message read may wait. */
export const MAX_MESSAGE_WAIT_SECONDS = 50;

/** Events that end a wait: a new message, a turn's end, or a request for input. */
const WAKE = new Set([
  "task.instruction",
  "agent.message",
  "agent.reply",
  "agent.visual",
  "task.turn_ended",
  "task.completed",
  "task.failed",
  "task.interrupted",
  "agent.input_required",
]);

/**
 * A task's complete messages after a cursor, for the parent agent. With a
 * wait, it returns as soon as a message follows the cursor, the turn ends
 * or input is needed, or when the wait runs out.
 */
export async function pollMessages(
  c: Control,
  owner: string,
  id: string,
  after: number,
  waitSeconds: number,
  signal?: AbortSignal,
) {
  const { store, visuals, drafts } = c;
  const read = () => readMessages(store, visuals, owner, id, after);
  let result = read();

  if (!result.settled && waitSeconds > 0) {
    const changed = new AbortController();

    const onEvent = (event: Event, eventOwner: string) => {
      if (
        eventOwner === owner &&
        event.task_id === id &&
        WAKE.has(event.type)
      ) {
        changed.abort();
      }
    };

    const onChange = (changedOwner: string | undefined) => {
      if (changedOwner === owner && store.find(id, owner)?.project_review) {
        changed.abort();
      }
    };

    store.bus.on("change", onChange);
    // The read and subscription are synchronous, so a task event cannot fall between them.
    store.bus.on("event", onEvent);

    try {
      await waitForChange(waitSeconds * 1000, changed.signal, signal);
    } finally {
      store.bus.off("event", onEvent);
      store.bus.off("change", onChange);
    }

    result = read();
  }

  const { task, messages } = result;
  // A read that waited out its time shows the text written so far.
  const draft = !result.settled ? drafts.get(id) : undefined;

  return {
    messages,
    next_cursor: Math.max(after, store.lastEventId(id)),
    status: task.status,
    turn: task.turn,
    running: !task.project_review && busyStatuses.includes(task.status),
    ...(task.waiting_reason && { waiting_reason: task.waiting_reason }),
    pending_input: task.pending_input ?? null,
    ...pendingResponse(c, task),
    queued_messages: task.queue.length,
    ...(task.plan ? { plan: planSummary(task.plan) } : {}),
    ...(draft ? { draft } : {}),
  };
}

/** Both parent tools read the same entries and request only their file lists. */
export function readMessages(
  store: Store,
  visuals: Visuals,
  owner: string,
  id: string,
  after: number,
  messageId?: string,
) {
  const task = store.get(id, owner);
  const events = store.conversationEvents(id, after);
  const { outcomes, updates } = turnResults(events);
  const wsl = wslPaths();

  const entries: ConversationEntry[] = conversation(task, events, (file) =>
    toWindowsPath(wsl, visuals.path(id, file)),
  );

  for (const outcome of outcomes.values()) {
    if (showsTurnFiles(outcome)) entries.push(outcome);
  }

  const selected = entries.filter((m) => {
    if (messageId !== undefined) return m.id === messageId;
    if (!after || m.event_id > after) return true;

    return m.kind === "reply" && (updates.get(m.turn) ?? 0) > after;
  });

  attachTurnChanges(store.database, id, selected.filter(showsTurnFiles));

  const messages = selected
    .filter((m) => m.kind !== "outcome" || m.changes)
    .sort((a, b) => a.event_id - b.event_id);

  return {
    task,
    messages,
    settled:
      !!task.project_review ||
      messages.length > 0 ||
      events.some(
        (e) =>
          e.id > after &&
          (e.type === "task.turn_ended" ||
            e.type === "agent.input_required" ||
            e.type === "task.interrupted"),
      ),
  };
}
