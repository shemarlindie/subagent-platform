import type { Event } from "../../../../shared/events/types.ts";
import { toWindowsPath } from "../../../../shared/filesystem/wsl-paths.ts";
import {
  conversation,
  MESSAGE_EVENTS,
} from "../../../../shared/tasks/conversation/messages.ts";
import { busyStatuses } from "../../../../shared/tasks/model.ts";
import { planSummary } from "../../../../shared/tasks/plan.ts";
import { wslPaths } from "../../../platform/wsl/windows-host.ts";
import type { Visuals } from "../../visuals/visuals.ts";
import type { Store } from "../storage/store.ts";
import type { Drafts } from "./drafts.ts";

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
  store: Store,
  drafts: Drafts,
  visuals: Visuals,
  owner: string,
  id: string,
  after: number,
  waitSeconds: number,
) {
  const read = () => readMessages(store, visuals, owner, id, after);
  let result = read();

  if (!result.settled && waitSeconds > 0) {
    const { promise, resolve } = Promise.withResolvers<void>();

    const onEvent = (event: Event, eventOwner: string) => {
      if (
        eventOwner === owner &&
        event.task_id === id &&
        WAKE.has(event.type)
      ) {
        resolve();
      }
    };

    const onChange = (changed: string | undefined) => {
      if (changed === owner && store.find(id, owner)?.project_review) resolve();
    };

    store.bus.on("change", onChange);
    // The read and subscription are synchronous, so a task event cannot fall between them.
    store.bus.on("event", onEvent);
    const timer = setTimeout(resolve, waitSeconds * 1000);

    try {
      await promise;
    } finally {
      clearTimeout(timer);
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
    queued_messages: task.queue.length,
    ...(task.plan ? { plan: planSummary(task.plan) } : {}),
    ...(draft ? { draft } : {}),
  };
}

function readMessages(
  store: Store,
  visuals: Visuals,
  owner: string,
  id: string,
  after: number,
) {
  const task = store.get(id, owner);

  const events = store.conversationEvents(id, [
    ...MESSAGE_EVENTS,
    "task.turn_ended",
    "agent.input_required",
  ]);

  const wsl = wslPaths();

  // A read from the start includes the request, which has no event.
  const messages = conversation(task, events, (file) =>
    toWindowsPath(wsl, visuals.path(id, file)),
  ).filter((m) => m.event_id > after || (after === 0 && m.kind === "request"));

  return {
    task,
    messages,
    settled:
      !!task.project_review ||
      messages.length > 0 ||
      events.some(
        (e) =>
          e.id > after &&
          (e.type === "task.turn_ended" || e.type === "agent.input_required"),
      ),
  };
}
