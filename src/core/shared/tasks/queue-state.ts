import type { QueuedMessage, Sender, TaskView } from "./model.ts";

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

/** A queued message's new text, and the text it replaces. */
export type QueuedEdit = { previous: string; message: string };

/**
 * The queued message with its new text. The sender stays, and their own text is
 * kept while the other author's edit replaces it.
 */
export function editedMessage(
  m: QueuedMessage,
  { previous, message }: QueuedEdit,
  by: Sender,
): QueuedMessage {
  if (m.message !== previous) {
    throw new Error(
      "That message was edited since you read it, so your change wasn't saved. Read its latest text, then edit it again.",
    );
  }

  if (message === previous) return m;
  const original = m.original ?? m.message;
  const theirs = by === m.from || message === original;

  return { ...m, message, original: theirs ? undefined : original };
}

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

/** Refuses a change while only the user can say whether a message arrived. */
export function checkDelivery(messages: readonly QueuedMessage[]) {
  if (messages.some((m) => m.submission === "uncertain")) {
    throw new Error(
      "Resolve the earlier message's delivery in the panel first.",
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
