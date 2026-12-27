import {
  chatWindow,
  fileTargets,
  type ChatWindowArgs,
} from "../../../../shared/tasks/conversation/chat-window.ts";
import { chatItems } from "../../../../shared/tasks/conversation/chat.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import type { Attachments } from "../../attachments/attachments.ts";
import { attachTurnChanges } from "../../changes/turn-files.ts";
import type { Store } from "../storage/store.ts";

/** The first page reaches back to the first unread item unless the caller asks for the latest. */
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

  const { sent, results } = fileTargets(window);
  attachTurnChanges(store.database, task.id, results);

  if (sent.size) {
    for (const { file: _, ...attachment } of attachments.list(task.id)) {
      const message = sent.get(attachment.message_id);
      if (message) (message.attachments ??= []).push(attachment);
    }
  }

  return { ...window, next_cursor: Math.max(after, events.at(-1)?.id ?? 0) };
}
