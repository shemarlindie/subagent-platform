import type { QueuedMessage, Sender, TaskView } from "./model.ts";

/** What a queue change returns: enough to see its effect without the whole task. */
export type QueueState = Pick<
  TaskView,
  | "id"
  | "status"
  | "turn"
  | "updated_at"
  | "queue"
  | "queue_paused"
  | "pending_steers"
>;

export const queueState = ({
  id,
  status,
  turn,
  updated_at,
  queue,
  queue_paused,
  pending_steers,
}: TaskView): QueueState => ({
  id,
  status,
  turn,
  updated_at,
  queue,
  queue_paused,
  pending_steers,
});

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
 * The queued message with its new text, or as it was if the text is the same.
 * The sender stays, and their own text is kept while the other author's edit
 * replaces it.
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
