import type { QueuedMessage, TaskView } from "./model.ts";

/** What a queue change returns: enough to see its effect without the whole task. */
export const queueState = (task: TaskView) => ({
  id: task.id,
  status: task.status,
  turn: task.turn,
  updated_at: task.updated_at,
  queue: task.queue,
  queue_paused: task.queue_paused,
  pending_steers: task.pending_steers,
});

export type QueueState = ReturnType<typeof queueState>;

/** Where a removed queued message goes back. */
export type QueuePlacement = { message_id: string; index: number };

/** A move also returns where the message was. */
export type QueueMove = QueueState & { previous_index: number };

/** A removal also returns what it took, which a restore puts back. */
export type QueueRemoval = QueueState & { removed: QueuePlacement[] };

/** A restore also returns the IDs of the messages it put back. */
export type QueueRestore = QueueState & { restored: string[] };

/** The queue with a message at `index`. Steers the worker already has come first. */
export function withMessageAt(
  queue: readonly QueuedMessage[],
  m: QueuedMessage,
  index: number,
) {
  const first = queue.filter((q) => q.recorded).length;
  const at = m.recorded ? Math.min(index, first) : Math.max(index, first);

  return queue.toSpliced(at, 0, m);
}

/** The message that may have arrived, which holds the queue until the user decides. */
export const uncertainMessage = (queue: readonly QueuedMessage[]) =>
  queue.find((m) => m.submission === "uncertain");

/** Refuses a change until the user decides about a message that may have arrived. */
export function checkDelivery(messages: readonly QueuedMessage[]) {
  if (uncertainMessage(messages)) {
    throw new Error(
      "The worker may already have received a held message. Choose whether to send it again in the Delegated Work panel first.",
    );
  }
}

/** The listed messages still in the queue, or every one without a list, and their places. */
export function removableMessages(
  queue: readonly QueuedMessage[],
  ids?: readonly string[],
) {
  const messages = queue.filter((m) => !ids || ids.includes(m.id));

  if (ids && !messages.length) {
    throw new Error("Nothing was removed because it's no longer queued.");
  }

  checkDelivery(messages);

  const placements: QueuePlacement[] = messages.map((m) => ({
    message_id: m.id,
    index: queue.indexOf(m),
  }));

  return { messages, placements };
}

/** The removed messages that can go back, each once and in queue order. */
export function restorableMessages(
  removed: ReadonlyMap<string, QueuedMessage>,
  placements: readonly QueuePlacement[],
) {
  const places = new Map(placements.map((p) => [p.message_id, p.index]));

  const restorable = [...places].flatMap(([id, index]) => {
    const m = removed.get(id);

    return m ? [{ m, index }] : [];
  });

  if (!restorable.length) {
    throw new Error("Nothing was restored. Only removed messages can go back.");
  }

  return restorable.toSorted((a, b) => a.index - b.index);
}
