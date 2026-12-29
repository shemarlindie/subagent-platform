import type { MessageAttachment } from "../../../../core/shared/attachments/model.ts";
import type { ModelChoice } from "../../../../core/shared/providers/types.ts";
import type { ChatWindow } from "../../../../core/shared/tasks/conversation/chat-window.ts";
import type { ChatItem } from "../../../../core/shared/tasks/conversation/chat.ts";

/** The selected task's Chat as read so far. */
export type ChatState = {
  task: string;
  missing?: true;
  /** The models the task's next turn is offered, once the service has read them. */
  models?: ModelChoice[];
  items: ChatItem[];
  /** The last event read; the next read asks only for what follows. */
  cursor: number;
  /** Earlier items remain to load. */
  older?: true;
  /** Each view asks for the page before `items` until one returns it. */
  loadingOlder?: true;
  /** Newer items remain to load, so `items` doesn't reach the latest. */
  newer?: true;
  /** Each view asks for the page after `items` until one returns it. */
  loadingNewer?: true;
  /** Each view reads the latest page afresh until one returns it. */
  loadingLatest?: true;
};

/** A view's Chat after a cursor. */
export type ChatRead = ChatWindow & {
  next_cursor: number;
  missing?: true;
  models?: ModelChoice[];
};

/**
 * Adds a read's items to those shown. An earlier page goes first and a later
 * page last. An item read again (a message the turn's reply took over, or an
 * outcome row given its error) replaces the earlier one where it is. New items
 * follow.
 */
function mergeItems(shown: ChatItem[], read: ChatRead) {
  if (!read.earlier && !read.later && !read.items.length) return shown;

  const items = new Map<string, ChatItem>();

  for (const page of [read.earlier, shown, read.later, read.items]) {
    for (const item of page ?? []) items.set(item.id, item);
  }

  return [...items.values()];
}

/** Adds a read to the Chat already shown. */
export function mergeChat(
  previous: ChatState | undefined,
  task: string,
  read: ChatRead,
): ChatState {
  const shown = previous?.task === task ? previous : undefined;

  // A view that asked before the request, or was overtaken, leaves it open.
  const loadingOlder = shown?.loadingOlder && read.older && !read.earlier;
  const loadingNewer = shown?.loadingNewer && read.newer && !read.later;

  return {
    task,
    items: mergeItems(shown?.items ?? [], read),
    cursor: read.next_cursor,
    ...(read.missing && { missing: true }),
    // The service keeps the last eligible list. Omission can mean access was withdrawn.
    models: read.models,
    ...(read.older && { older: true }),
    ...(loadingOlder && { loadingOlder: true }),
    ...(read.newer && { newer: true }),
    ...(loadingNewer && { loadingNewer: true }),
  };
}

/** A task's message attachments by message id, from its Chat as read so far. */
export function messageAttachments(chat: ChatState | undefined, task: string) {
  const attached = new Map<string, MessageAttachment[]>();
  if (chat?.task !== task) return attached;

  for (const item of chat.items) {
    if (item.kind === "message" && item.message.attachments?.length) {
      attached.set(item.message.id, item.message.attachments);
    }
  }

  return attached;
}
