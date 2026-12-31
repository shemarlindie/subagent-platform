import { changeCostLimit } from "../../../../shared/tasks/budget.ts";
import { checkWaitingLimit } from "../../../../shared/tasks/conversation/waiting-limit.ts";
import type { Task, TaskMessage } from "../../../../shared/tasks/model.ts";
import type { Store } from "../storage/store.ts";
import { validateBudgets } from "./budget.ts";
import type { Control } from "./control.ts";
import {
  holdSteer,
  interruptInput,
  joinsUnsent,
  queueSent,
  queueSnapshot,
  recordMessage,
  recordQueueChange,
  requeue,
} from "./queue.ts";
import {
  messageDelivery,
  type RecordSend,
  type SendOptions,
  type SentMessage,
} from "./send-requests.ts";
import { uncertainSteer } from "./steer-delivery.ts";
import { measureTaskWrite, sendRef } from "./timing.ts";

/**
 * Rolls back the active turn's object as well as durable send acceptance.
 * `requestId` correlates the send's timing without being recorded.
 */
export function commitSend(
  store: Store,
  task: Task,
  write: () => void,
  requestId?: string,
) {
  // Sends mutate the collections below in place. Keep references to worker-owned state.
  const before = {
    ...task,
    queue: [...task.queue],
    pending_steers: [...task.pending_steers],
  };

  measureTaskWrite({ task_id: task.id, send_ref: sendRef(requestId) }, () =>
    store.taskTransaction(task, write, before),
  );
}

/** Only a delivery decision or an explicit retry can release these messages. */
export const followUpHeld = (task: Task) =>
  task.retry_pending || !!uncertainSteer(task);

type Send = {
  save: () => void;
  options: SendOptions;
  record: RecordSend;
  review: Task["project_review"];
};

type Accept = (state: SentMessage["state"], write: () => void) => SentMessage;

/** Commit the message, attachments and receipt together before contacting a running worker. */
export async function acceptSend(
  c: Control,
  t: Task,
  m: TaskMessage,
  { save, options, record, review }: Send,
): Promise<SentMessage> {
  const { id, owner } = t;
  const a = c.active.get(id);
  const delivery = messageDelivery(t, options);

  const accept: Accept = (state, write) => {
    let budget: SentMessage["budget"];

    commitSend(
      c.store,
      t,
      () => {
        validateBudgets(c.providers.get(t.provider), {
          budget: { ...t.budget, ...options.budget },
        });

        if (options.budget) budget = changeCostLimit(t, options.budget);
        write();
        c.archives.records.unarchive(t);
        save();
        record(m.id, state);
      },
      options.request_id,
    );

    return { task: t, message_id: m.id, state, budget };
  };

  if (followUpHeld(t)) {
    return accept("queued", () => queueSent(c.store, t, m, "queue"));
  }

  if (!c.busy(t)) {
    return sendFollowUp(c, t, m, delivery, review, accept);
  }

  if (t.pending_input && delivery === "steer") {
    throw new Error(
      "The worker is waiting for input, so it can't be steered. Answer its request, or queue the message.",
    );
  }

  const commands = c.runsCommands(t);

  if (
    delivery === "queue" ||
    (!a && !joinsUnsent(c.store, t, m.message, commands))
  ) {
    return accept("queued", () => queueSent(c.store, t, m, delivery));
  }

  let state: SentMessage["state"] = "started";

  if (delivery === "steer") {
    checkWaitingLimit(t, 1);
    if (a) state = "pending_steer";
  } else if (a) {
    const next = interruptInput(c.store, t, commands, c.approved(t), {
      message: m,
      prompted: a.prompted,
    });

    // Taking an earlier steer frees a slot even when this message has to wait.
    checkWaitingLimit(t, next?.taken.length ? 0 : 1);
    if (!next?.taken.includes(m)) state = "queued";
  }

  const result = accept(state, () => {
    if (a) t.pending_steers.push(m);
    else c.store.messages.deliver(t.id, [m]);
    recordMessage(c.store, t, m, delivery);
    c.store.save(t);
  });

  if (a && delivery === "interrupt") {
    result.task = await c.interrupt(owner, id, true);
  } else if (a && !a.deliver(m)) {
    result.state = "queued";
    record(m.id, result.state);
  }

  return result;
}

/** Keep a follow-up out of the runnable queue when its worker needs a decision. */
function sendFollowUp(
  c: Control,
  t: Task,
  m: TaskMessage,
  delivery: ReturnType<typeof messageDelivery>,
  review: Task["project_review"],
  accept: Accept,
) {
  const held = !joinsUnsent(c.store, t, m.message, c.runsCommands(t));

  const sent = accept(held || review ? "queued" : "started", () => {
    if (held) checkWaitingLimit(t, 1);
    const before = queueSnapshot(t);
    if (held) holdSteer(t, m);
    else c.store.messages.deliver(t.id, [m]);
    delete t.queue_paused;
    requeue(t);
    if (review) c.reviews.hold(t, review);
    c.store.save(t);
    recordMessage(c.store, t, m, delivery);
    recordQueueChange(c.store, t, before);
    if (!review) c.store.event(t, "task.queued");
  });

  if (!review) c.startQueued(t, "followup");

  return sent;
}
