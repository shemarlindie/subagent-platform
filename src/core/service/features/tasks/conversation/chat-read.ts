import {
  chatWindow,
  type ChatWindowArgs,
} from "../../../../shared/tasks/conversation/chat-window.ts";
import {
  chatItems,
  type ChatItem,
} from "../../../../shared/tasks/conversation/chat.ts";
import type { ConversationMessage } from "../../../../shared/tasks/conversation/messages.ts";
import type { TurnOutcome } from "../../../../shared/tasks/conversation/turn-results.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import type { Attachments } from "../../attachments/attachments.ts";
import { attachTurnChanges } from "../../changes/turn-files.ts";
import type { Store } from "../storage/store.ts";

/**
 * A task's Chat window (see `chatWindow`) as a panel view returns it. An item
 * read again replaces the earlier one with its id, so each sent message
 * carries its attachments, which never change, whenever it's read. The first
 * read also returns the request with its attachments, and reaches back to
 * the first item an unread task's user hasn't read, ending a page after it.
 * With `latest`, it returns the latest page whether or not the task is unread.
 */
export function chatRead(
  store: Store,
  attachments: Attachments,
  task: Task,
  args: Omit<ChatWindowArgs, "unreadThrough"> & { latest?: boolean },
) {
  const { after, from, to, older, newer, latest } = args;
  // A page is read whether or not anything is newer than the cursor.
  const events = store.chatEvents(task.id, older || newer ? 0 : after);

  // With nothing newer, the panel's window stands, and so does what surrounds it.
  if (after > 0 && !events.length) {
    return {
      items: [],
      ...(from !== undefined && { older: true as const }),
      ...(to !== undefined && { newer: true as const }),
      next_cursor: after,
    };
  }

  const read =
    after === 0 && from === undefined && !latest && store.readState(task.id);

  const window = chatWindow(chatItems(task, events), {
    ...args,
    ...(read && read.unread && { unreadThrough: read.through }),
  });

  const returned = [
    ...(window.earlier ?? []),
    ...window.items,
    ...(window.later ?? []),
  ];

  attachFiles(store, attachments, task.id, returned);

  return { ...window, next_cursor: Math.max(after, events.at(-1)?.id ?? 0) };
}

/** Limit both file queries to the requested chat window. */
function attachFiles(
  store: Store,
  attachments: Attachments,
  taskId: string,
  returned: ChatItem[],
) {
  const entries: (ConversationMessage | TurnOutcome)[] = [];
  const messages: ConversationMessage[] = [];

  for (const item of returned) {
    if (item.kind === "outcome") entries.push(item);
    if (item.kind !== "message") continue;
    if (item.message.from === "worker") entries.push(item.message);
    else messages.push(item.message);
  }

  attachTurnChanges(store.database, taskId, entries);

  // Pages of worker output alone skip the read.
  const attached = messages.length ? attachments.list(taskId) : [];

  for (const { file: _, ...a } of attached) {
    const message = messages.find((m) => m.id === a.message_id);
    if (message) message.attachments = [...(message.attachments ?? []), a];
  }
}
