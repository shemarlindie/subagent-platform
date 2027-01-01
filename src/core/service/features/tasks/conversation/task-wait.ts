import type { Event } from "../../../../shared/events/types.ts";
import { currentActivityStatus } from "../../../../shared/tasks/activity/activity-status.ts";
import { busyStatuses, type Task } from "../../../../shared/tasks/model.ts";
import { replyFrom } from "../../../../shared/tasks/task-list.ts";
import {
  RATE_LIMIT_WAIT,
  stopped,
} from "../../../../shared/tasks/task-status.ts";
import type { Control } from "../runtime/control.ts";
import { snippet, waitingOn } from "./attention.ts";
import { MAX_MESSAGE_WAIT_SECONDS } from "./message-poll.ts";
import { waitForStore } from "./updates.ts";

/** Recorded when a task has no work left, such as a queued message or subagents. */
const ENDED = ["task.completed", "task.failed", "task.interrupted"];
const ASKED = "agent.input_required";

const rateLimited = (e: Event) =>
  e.presentation?.statusTitle === RATE_LIMIT_WAIT;

/**
 * The newest event a marker covers, then the project reviews it covers, which
 * have no event.
 */
export const markerPattern = /^\d+(:[\w-]+)*$/;

/** The rate limit a running task waits on, if it started after `cursor`. */
function rateLimit(c: Control, task: Task, cursor: number) {
  if (task.status !== "running") return undefined;
  const events = c.store.recentEvents(task.id, task.owner);
  if (currentActivityStatus(events).text !== RATE_LIMIT_WAIT) return undefined;

  const limit = events.findLast(rateLimited);
  if (!limit || limit.id <= cursor) return undefined;
  const resetsAt = limit.presentation?.resetsAt;

  return {
    kind: "rate_limit",
    reason: RATE_LIMIT_WAIT,
    ...(resetsAt && { resets_at: new Date(resetsAt * 1000).toISOString() }),
  };
}

const busy = (task: Task) => busyStatuses.includes(task.status);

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
  const cursor = Number(after ?? 0);

  // By task, where the newest one wins.
  const unread = marker
    ? undefined
    : new Map(
        c.pendingUpdates
          .pending(owner, conversation)
          .filter((e) => e.type === "agent.reply")
          .map((e) => [e.task_id, e]),
      );

  const since = (task: Task, types: string[]) =>
    !marker || !!store.nextEventOfType(task.id, cursor, types);

  const change = (task: Task, event?: Event) => {
    const reply = replyFrom(event);
    const held = waitingOn(c, task, reply);

    if (held) {
      const isNew = task.project_review
        ? !reviews.includes(task.project_review.id)
        : since(task, task.pending_input ? [ASKED] : ENDED);

      return isNew ? held : undefined;
    }

    const limit = rateLimit(c, task, cursor);
    if (limit) return limit;
    const missed = unread?.get(task.id);
    if (busy(task) || !(marker ? since(task, ENDED) : missed)) return undefined;

    if (stopped(task)) {
      return { kind: "stopped", reason: "The worker was stopped." };
    }

    const news = replyFrom(missed) ?? reply;

    return (
      news && { kind: "finished", reason: snippet(news.recap ?? news.text) }
    );
  };

  const entries = store.list(owner, { conversation, archived: "exclude" });

  return {
    changed: entries.flatMap(({ task, reply }) => {
      const found = change(task, reply);

      return found ? [{ id: task.id, title: task.title, ...found }] : [];
    }),
    running: entries.filter(({ task }) => busy(task)).length,
    marker: [
      store.lastEventId(),
      ...entries.flatMap(({ task }) => task.project_review?.id ?? []),
    ].join(":"),
  };
}

export type TaskChanges = ReturnType<typeof readChanges>;

/**
 * Waits until one of a chat's tasks ends or can't go on, and returns what
 * changed after `marker`. Returns at once when nothing is running, and empty
 * when the wait runs out.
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

  const wakes = (event: Event) =>
    (event.type === ASKED ||
      ENDED.includes(event.type) ||
      rateLimited(event)) &&
    c.store.find(event.task_id, owner)?.conversation_id === conversation;

  await waitForStore(
    c.store,
    owner,
    MAX_MESSAGE_WAIT_SECONDS * 1000,
    { event: wakes },
    signal,
  );

  return readChanges(c, owner, conversation, result.marker);
}
