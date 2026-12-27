import type { Event } from "../../../src/core/shared/events/types.ts";
import {
  chatWindow,
  fileTargets,
  type ChatWindowArgs,
} from "../../../src/core/shared/tasks/conversation/chat-window.ts";
import { chatItems } from "../../../src/core/shared/tasks/conversation/chat.ts";
import type { Task } from "../../../src/core/shared/tasks/model.ts";
import { chatAttachments } from "./attachment-scenarios.ts";
import { previewTurnFiles } from "./turn-files.ts";
import { previewReadState } from "./unread-tools.ts";

/** A fixture task's Chat for a view, read as the service's `chatRead` reads it. */
export function previewChat(
  task: Task,
  events: Event[],
  args: Record<string, unknown>,
) {
  const after = Number(args.after ?? 0);
  const read = previewReadState(task.id);

  // The panel sends the window's bounds as the service's schema reads them.
  const bounds = args as Omit<ChatWindowArgs, "after" | "unreadThrough"> & {
    latest?: true;
  };

  const window = chatWindow(chatItems(task, events), {
    ...bounds,
    after,
    ...(read.unread && !bounds.latest && { unreadThrough: read.through }),
  });

  const { sent, results } = fileTargets(window);

  for (const entry of results) {
    entry.changes = previewTurnFiles[task.id]?.[entry.turn];
  }

  for (const message of sent.values()) {
    const attachments = chatAttachments(task.id, message.id);
    if (attachments?.length) message.attachments = attachments;
  }

  return { ...window, next_cursor: Math.max(after, events.at(-1)?.id ?? 0) };
}
