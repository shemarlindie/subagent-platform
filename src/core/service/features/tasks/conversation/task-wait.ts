import type { Event } from "../../../../shared/events/types.ts";
import { currentActivityStatus } from "../../../../shared/tasks/activity/activity-status.ts";
import { busyStatuses, type Task } from "../../../../shared/tasks/model.ts";
import { replyFrom } from "../../../../shared/tasks/task-list.ts";
import {
  RATE_LIMIT_WAIT,
  stopped,
} from "../../../../shared/tasks/task-status.ts";
import type { Control } from "../runtime/control.ts";
import { waitingOn } from "./attention.ts";
import { MAX_MESSAGE_WAIT_SECONDS } from "./message-poll.ts";
import { waitForChange } from "./updates.ts";

/** A restart can interrupt a turn without a `task.turn_ended`. */
const ENDED = ["task.turn_ended", "task.failed", "task.interrupted"];
const ASKED = "agent.input_required";

const rateLimited = (e: Event) =>
  e.presentation?.statusTitle === RATE_LIMIT_WAIT;

/**
 * The newest event a marker covers, then the project reviews it covers, which
 * have no event.
 */
export const markerPattern = /^\d+(:[\w-]+)*$/;

/** The rate limit a running task waits on, if any. */
function rateLimit(c: Control, task: Task) {
  if (task.status !== "running") return;
  const events = c.store.recentEvents(task.id, task.owner);
  if (currentActivityStatus(events).text !== RATE_LIMIT_WAIT) return;

  return events.findLast(rateLimited);
}

/**
 * What changed in a chat's tasks after `marker`. Without one, these are the
 * replies the parent hasn't read and the tasks that can't go on.
 */
function readChanges(
  c: Control,
  owner: string,
  conversation: string,
  marker?: string,
) {
  const { store } = c;
  const [after, ...reviews] = marker?.split(":") ?? [];
  const cursor = after === undefined ? undefined : Number(after);

  const unread = new Set(
    cursor === undefined
      ? c.pendingUpdates.pending(owner, conversation).map((e) => e.id)
      : [],
  );

  const since = (task: Task, types: string[]) =>
    cursor === undefined || !!store.nextEventOfType(task.id, cursor, types);

  const change = (task: Task, event?: Event) => {
    const reply = replyFrom(event);
    const held = waitingOn(c, task, reply);

    if (held) {
      const isNew = task.project_review
        ? !reviews.includes(task.project_review.id)
        : since(task, task.pending_input ? [ASKED] : ENDED);

      return isNew ? held : undefined;
    }

    if (event && reply) {
      const isNew =
        cursor === undefined ? unread.has(event.id) : event.id > cursor;

      if (isNew) return { kind: "finished", reason: reply.recap ?? reply.text };
    }

    if (stopped(task)) {
      return cursor !== undefined && since(task, ENDED)
        ? { kind: "stopped", reason: "The worker was stopped." }
        : undefined;
    }

    const limit = rateLimit(c, task);
    if (!limit || limit.id <= (cursor ?? 0)) return undefined;
    const resetsAt = limit.presentation?.resetsAt;

    return {
      kind: "rate_limit",
      reason: RATE_LIMIT_WAIT,
      ...(resetsAt && { resets_at: new Date(resetsAt * 1000).toISOString() }),
    };
  };

  const entries = store.list(owner, { conversation, archived: "exclude" });

  return {
    changed: entries.flatMap(({ task, reply }) => {
      const found = change(task, reply);

      return found ? [{ id: task.id, title: task.title, ...found }] : [];
    }),
    running: entries.filter(({ task }) => busyStatuses.includes(task.status))
      .length,
    marker: [
      store.lastEventId(),
      ...entries.flatMap(({ task }) => task.project_review?.id ?? []),
    ].join(":"),
  };
}

export type TaskChanges = ReturnType<typeof readChanges>;

/**
 * Waits until one of a chat's tasks ends its turn or can't go on, and returns
 * what changed after `marker`. Returns at once when nothing is running, and
 * empty when the wait runs out.
 */
export async function waitForTasks(
  c: Control,
  owner: string,
  conversation: string,
  marker?: string,
  signal?: AbortSignal,
) {
  const result = readChanges(c, owner, conversation, marker);
  if (result.changed.length || !result.running) return result;

  const { store } = c;
  const changed = new AbortController();

  const onEvent = (event: Event, eventOwner: string) => {
    if (
      eventOwner === owner &&
      (event.type === ASKED ||
        ENDED.includes(event.type) ||
        rateLimited(event)) &&
      store.find(event.task_id, owner)?.conversation_id === conversation
    ) {
      changed.abort();
    }
  };

  // The read and subscription are synchronous, so no event falls between them.
  store.bus.on("event", onEvent);

  try {
    await waitForChange(
      MAX_MESSAGE_WAIT_SECONDS * 1000,
      changed.signal,
      signal,
    );
  } finally {
    store.bus.off("event", onEvent);
  }

  return readChanges(c, owner, conversation, result.marker);
}
