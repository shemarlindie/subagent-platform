import { slashCommand } from "../../../../shared/tasks/conversation/commands.ts";
import { checkWaitingLimit } from "../../../../shared/tasks/conversation/waiting-limit.ts";
import {
  busyStatuses,
  type QueuedMessage,
  type Sender,
  type Task,
  type TaskMessage,
} from "../../../../shared/tasks/model.ts";
import {
  editedMessage,
  type QueuedEdit,
  type QueuePlacement,
} from "../../../../shared/tasks/queue-state.ts";
import { now } from "../../../../shared/time.ts";
import type { Store } from "../storage/store.ts";
import { costLimitReached } from "./budget.ts";
import type { QueueCause, QueueWaits } from "./queue-wait.ts";
import { uncertainSteer } from "./steer-delivery.ts";

/** A message as events record it. */
const sentMessage = ({ id, message, from, original }: TaskMessage) => ({
  message_id: id,
  message,
  from,
  original,
});

/** The queue as `task.queue_changed` records it. */
export function queueSnapshot(t: Task) {
  return {
    queue: t.queue.map(sentMessage),
    paused: !!t.queue_paused,
  };
}

type QueueSnapshot = ReturnType<typeof queueSnapshot>;

/** Records the queue when it differs from `before`. Runs inside a transaction. */
export function recordQueueChange(
  store: Store,
  t: Task,
  before: QueueSnapshot,
) {
  const after = queueSnapshot(t);

  if (JSON.stringify(after) !== JSON.stringify(before)) {
    store.event(t, "task.queue_changed", after);
  }
}

/** Commit a queue mutation and its visible change, joining any send or outcome transaction. */
export function commitQueue(store: Store, t: Task, change: () => void) {
  const before = queueSnapshot(t);

  store.taskTransaction(t, () => {
    change();
    store.save(t);
    recordQueueChange(store, t, before);
  });
}

/** Stop a queued or reviewed start, preserving later messages for an explicit resume. */
export function interruptQueued(store: Store, task: Task) {
  commitQueue(store, task, () => {
    task.status = "interrupted";
    task.completed_at = now();
    delete task.waiting_reason;
    delete task.pending_opening;
    if (task.queue.length) task.queue_paused = true;
    store.event(task, "task.interrupted");
  });
}

/** Preview the next turn at admission and choose its input again after shutdown. */
export function interruptInput(
  store: Store,
  t: Task,
  commands: boolean,
  approved: boolean,
  incoming?: { message: TaskMessage; prompted: boolean },
) {
  if (!approved || t.pending_steers.some((m) => m.submission === "attempted")) {
    return;
  }

  const pending = incoming
    ? [...t.pending_steers, incoming.message]
    : t.pending_steers;

  const { text, held = [] } = Object.groupBy(pending, (m) =>
    commands && slashCommand(m.message) ? "held" : "text",
  );

  const taken = text ?? held.splice(0, 1);
  const first = taken[0];
  if (!first) return;

  // The running worker normally takes its prompt. An incompatible unsent prompt runs first.
  if (!incoming?.prompted && !joinsUnsent(store, t, first.message, commands)) {
    return { taken: [], held: pending };
  }

  return { taken, held };
}

/** Return unconsumed steers to the queue. Unconfirmed delivery pauses it. */
export function finishSteers(t: Task) {
  t.queue.unshift(
    ...t.pending_steers.map((message): QueuedMessage => ({
      ...message,
      submission: message.submission === "attempted" ? "uncertain" : undefined,
      delivery: "steer",
      recorded: true,
    })),
  );

  t.pending_steers = [];

  if (uncertainSteer(t)) t.queue_paused = true;
}

/**
 * Puts a steer that needs a turn of its own, such as a command, at the front
 * of the queue, after the steers already waiting there so they run in the
 * order they were sent.
 */
export function holdSteer(t: Task, m: TaskMessage) {
  const waiting = t.queue.findIndex((q) => !q.recorded);

  t.queue.splice(waiting === -1 ? t.queue.length : waiting, 0, {
    ...m,
    delivery: "steer",
    recorded: true,
  });
}

/**
 * Adds a sent message to the queue. Any other delivery lands here only when
 * the turn waiting to start can't take it, and is recorded as sent and waits
 * at the front.
 */
export function queueSent(
  store: Store,
  t: Task,
  m: TaskMessage,
  delivery: QueuedMessage["delivery"],
) {
  checkWaitingLimit(t, 1);

  commitQueue(store, t, () => {
    if (delivery === "queue") {
      t.queue.push({ ...m, delivery });
    } else {
      holdSteer(t, m);
      recordMessage(store, t, m, delivery);
    }
  });
}

export function recordMessage(
  store: Store,
  t: Task,
  m: TaskMessage,
  delivery: QueuedMessage["delivery"],
) {
  store.event(t, "task.instruction", { ...sentMessage(m), delivery });
}

/** Records a queued message as sent, for the turn it starts. */
export function deliverNext(store: Store, t: Task) {
  const m = t.queue.shift();
  if (!m) return;
  if (!m.recorded) recordMessage(store, t, m, m.delivery);
  store.messages.deliver(t.id, [m]);

  return m;
}

/** Marks a task as having its next turn ready to start. */
export function requeue(t: Task) {
  t.status = "queued";
  delete t.error;
  delete t.error_code;
  delete t.completed_at;
}

/** Refuses to resume a queue whose next turn couldn't run. */
export function checkQueueResume(t: Task, approved: boolean) {
  if (!approved) {
    throw new Error("Add this task's project again to resume its queue.");
  }

  if (costLimitReached(t)) {
    throw new Error(
      "This task reached its cost limit. Raise or remove the limit to resume its queue.",
    );
  }

  if (uncertainSteer(t)) {
    throw new Error("Resolve the earlier message first.");
  }
}

/** Advances a paused queue in the transaction that authorized its change. */
export function advanceQueue(
  store: Store,
  t: Task,
  busy: boolean,
  commands: boolean,
) {
  delete t.queue_paused;

  if (busy) return false;
  const next = t.queue[0];
  if (!next && !t.retry_pending) return false;

  if (
    next &&
    (!t.retry_pending || t.error_code === "execution_lost") &&
    joinsUnsent(store, t, next.message, commands)
  ) {
    deliverNext(store, t);
  }

  delete t.retry_pending;
  requeue(t);
  store.event(t, "task.queued");

  return true;
}

/**
 * Advance eligible messages in the same transaction as their previous turn's
 * outcome. Without project approval no turn can start, so they all wait.
 */
export function advanceAfterTurn(
  store: Store,
  t: Task,
  sendPending: boolean,
  runsCommands: boolean,
  approved: boolean,
  waits: QueueWaits,
) {
  const before = queueSnapshot(t);

  const queued = (cause: QueueCause) =>
    store.database.afterCommit(() => waits.queued(t.id, cause));

  const input = sendPending
    ? interruptInput(store, t, runsCommands, approved)
    : undefined;

  if (input?.taken.length) {
    t.pending_steers = input.held;
    store.messages.deliver(t.id, input.taken);
  }

  finishSteers(t);

  if (input) {
    requeue(t);
    queued("interrupt_send");
  } else if (t.status !== "completed" || !approved) {
    if (t.queue.length) t.queue_paused = true;
  } else if (!t.queue_paused && deliverNext(store, t)) {
    requeue(t);
    queued("queued_message");
  }

  recordQueueChange(store, t, before);
}

function queuedMessage(t: Task, messageId: string) {
  const m = t.queue.find((m) => m.id === messageId);
  if (!m) throw new Error("That message is no longer queued.");

  return m;
}

/**
 * Whether a steer can join the unsent messages of a turn that hasn't
 * started. When the provider runs commands, a command needs the turn to
 * itself. The first turn already carries the task description.
 */
export function joinsUnsent(
  store: Store,
  t: Task,
  message: string,
  commands: boolean,
) {
  if (!commands) return true;
  const unsent = store.messages.unsent(t.id);

  return (
    (!unsent.length && t.turn > 0) ||
    ![message, ...unsent.map((m) => m.message)].some(slashCommand)
  );
}

/**
 * Moves a queued message into the turn's input, recording it exactly once.
 * One a turn waiting to start can't take moves to the front of the queue.
 */
export function steerQueuedMessage(
  store: Store,
  t: Task,
  messageId: string,
  active: boolean,
  commands: boolean,
) {
  if (!busyStatuses.includes(t.status)) {
    throw new Error("Steer a queued message while the task is busy.");
  }

  if (t.pending_input && !t.root_finished_at) {
    throw new Error("The worker is waiting for input, so it can't be steered.");
  }

  const message = queuedMessage(t, messageId);

  if (message.recorded) {
    throw new Error("That steer has already been sent to the worker.");
  }

  if (t.root_finished_at) {
    moveQueuedMessage(store, t, messageId, 0);

    return;
  }

  const m: TaskMessage = {
    id: message.id,
    message: message.message,
    from: message.from,
    original: message.original,
  };

  const held = !active && !joinsUnsent(store, t, m.message, commands);

  commitQueue(store, t, () => {
    t.queue = t.queue.filter((item) => item.id !== messageId);
    if (active) t.pending_steers.push(m);
    if (held) holdSteer(t, m);
    if (!t.queue.length && !t.retry_pending) delete t.queue_paused;

    if (!active && !held) store.messages.deliver(t.id, [m]);
    recordMessage(store, t, m, "steer");
  });

  return m;
}

/** Changes a queued message's text before it's sent. */
export function editQueuedMessage(
  store: Store,
  t: Task,
  messageId: string,
  edit: QueuedEdit,
  by: Sender,
) {
  const m = queuedMessage(t, messageId);

  if (m.recorded) {
    throw new Error("A steer the worker already has can't be edited.");
  }

  const edited = editedMessage(m, edit, by);
  if (edited === m) return;

  commitQueue(store, t, () => {
    t.queue = t.queue.map((item) => (item === m ? edited : item));
  });
}

/**
 * Moves a queued message to `index` in the queue. Steers the worker already
 * has stay at the front, so nothing moves ahead of them.
 */
export function moveQueuedMessage(
  store: Store,
  t: Task,
  messageId: string,
  index: number,
) {
  const m = queuedMessage(t, messageId);

  if (m.recorded) {
    throw new Error("A steer the worker already has stays at the front.");
  }

  const from = t.queue.indexOf(m);

  commitQueue(store, t, () => {
    const rest = t.queue.filter((q) => q !== m);
    const first = rest.filter((q) => q.recorded).length;
    rest.splice(Math.min(Math.max(index, first), rest.length), 0, m);
    t.queue = rest;
  });

  return from;
}

/**
 * Removes the listed messages, or every one without a list, and returns where
 * they were. A list of several skips messages that already left the queue.
 */
export function clearQueuedMessages(
  store: Store,
  t: Task,
  ids?: readonly string[],
): QueuePlacement[] {
  const [only, ...rest] = ids ?? [];
  if (only !== undefined && !rest.length) queuedMessage(t, only);

  const removed = ids ? t.queue.filter((m) => ids.includes(m.id)) : t.queue;
  if (!removed.length) return [];

  const placements = removed.map((m) => ({
    message_id: m.id,
    index: t.queue.indexOf(m),
  }));

  if (removed.some((m) => m.submission === "uncertain")) {
    throw new Error("Resolve the message's delivery first.");
  }

  commitQueue(store, t, () => {
    t.queue = t.queue.filter((m) => !removed.includes(m));
    if (!t.queue.length && !t.retry_pending) delete t.queue_paused;

    store.messages.remove(t.id, removed);

    for (const m of removed) {
      store.event(t, "task.message_removed", { message_id: m.id });
    }
  });

  return placements;
}

/**
 * Puts removed queued messages back at their places, with the identity,
 * text, sender and steer state they had when removed. Other messages stay as
 * they are. Restoring never starts a turn: a task that isn't busy keeps its
 * queue paused. Restore the archive state in the same transaction.
 */
export function restoreQueuedMessages(
  store: Store,
  t: Task,
  placements: readonly QueuePlacement[],
  busy: boolean,
  unarchive: () => void,
) {
  const places = new Map(placements.map((p) => [p.message_id, p.index]));

  const restoring = store.messages
    .removed(t.id, [...places.keys()])
    .map((m) => ({ m, index: places.get(m.id) ?? 0 }))
    .toSorted((a, b) => a.index - b.index);

  if (!restoring.length) return [];

  checkWaitingLimit(t, restoring.length);

  commitQueue(store, t, () => {
    for (const { m, index } of restoring) {
      const first = t.queue.filter((q) => q.recorded).length;

      // Steers the worker already has lead the queue.
      const at = m.recorded
        ? Math.min(index, first)
        : Math.min(Math.max(index, first), t.queue.length);

      t.queue.splice(at, 0, m);
    }

    if (!busy) t.queue_paused = true;
    unarchive();
  });

  return restoring.map(({ m }) => m.id);
}
