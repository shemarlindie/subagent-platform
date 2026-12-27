import type { Event } from "../../events/types.ts";
import type { Task } from "../model.ts";
import { chatItems, type ChatItem } from "./chat.ts";
import {
  showsTurnFiles,
  type ConversationEntry,
  type ConversationMessage,
} from "./messages.ts";

/** The fewest items a page of Chat holds, unless it reaches an end. */
const CHAT_PAGE_SIZE = 50;

/** What a view asks of Chat, besides the task. */
export type ChatWindowArgs = {
  /** The last event read. Only items updated after it return. */
  after: number;
  /** The first item the panel holds. Nothing before it returns. */
  from?: string;
  /** The last item the panel holds, while newer items remain. Nothing after it returns. */
  to?: string;
  /** Also return the page before `from`. */
  older?: boolean;
  /** Also return the page after `to`. */
  newer?: boolean;
  /** On the first read, the newest event the user had read of an unread task. */
  unreadThrough?: number;
};

/** The part of Chat a view returns. */
export type ChatWindow = {
  items: ChatItem[];
  /** The page before the panel's first item, in full, when asked for. */
  earlier?: ChatItem[];
  /** Items remain before what this read returned. */
  older?: true;
  /** The page after the panel's last item, in full, when asked for. */
  later?: ChatItem[];
  /** Items remain after what this read returned. */
  newer?: true;
};

/** Return the page and the rows that need attachments or turn files, including refreshed rows. */
export function chatPage(task: Task, events: Event[], args: ChatWindowArgs) {
  const window = chatWindow(chatItems(task, events), args);
  const { earlier = [], items, later = [] } = window;
  const sent = new Map<string, ConversationMessage>();
  const results: ConversationEntry[] = [];

  for (const item of [...earlier, ...items, ...later]) {
    if (item.kind !== "message" && item.kind !== "outcome") continue;
    const entry = item.kind === "message" ? item.message : item;

    if (entry.kind !== "outcome" && entry.from !== "worker") {
      sent.set(entry.id, entry);
    } else if (showsTurnFiles(entry)) {
      results.push(entry);
    }
  }

  const next_cursor = Math.max(args.after, events.at(-1)?.id ?? 0);

  return { page: { ...window, next_cursor }, sent, results };
}

/**
 * The start of the turn holding `index`: the item after the last turn outcome
 * before it, or the request.
 */
function turnStart(items: ChatItem[], index: number) {
  let start = Math.max(0, index);
  while (start > 0 && items[start - 1]?.kind !== "outcome") start--;

  return start;
}

/** The end of the turn holding `index`: after its outcome, or the latest item. */
function turnEnd(items: ChatItem[], index: number) {
  let end = Math.min(items.length, index + 1);
  while (end < items.length && items[end - 1]?.kind !== "outcome") end++;

  return end;
}

/** The page that ends before `end`, starting at a turn. */
const pageStart = (items: ChatItem[], end: number) =>
  turnStart(items, end - CHAT_PAGE_SIZE);

/** The page that starts at `start`, ending at a turn's end. */
const pageEnd = (items: ChatItem[], start: number) =>
  turnEnd(items, start + CHAT_PAGE_SIZE - 1);

const indexOf = (items: ChatItem[], id: string) =>
  items.findIndex((item) => item.id === id);

/**
 * The part of a task's Chat, `items`, that a view returns. The first read
 * (cursor 0) returns the latest page. For an unread task whose first unread
 * item comes before it, the first read instead returns the page from that
 * item's turn, so Chat opens at its New divider, and newer pages load as the
 * reader scrolls down. Later reads return only items from the panel's first
 * to its last, so an update to an item the panel hasn't loaded never lands
 * at an end, and `older` and `newer` add the page before or after at its
 * current version. Pages start and end at turns, so a turn's messages,
 * outcome and children load together, and a reply that moves within its turn
 * never moves across a page.
 */
export function chatWindow(
  items: ChatItem[],
  { after, from, to, older, newer, unreadThrough }: ChatWindowArgs,
): ChatWindow {
  let start = 0;
  let end = items.length;

  if (from !== undefined) {
    start = turnStart(items, indexOf(items, from));
  } else if (after === 0) {
    start = pageStart(items, items.length);

    const unread =
      unreadThrough === undefined
        ? -1
        : items.findIndex((item) => item.event_id > unreadThrough);

    if (unread >= 0 && turnStart(items, unread) < start) {
      start = turnStart(items, unread);
      end = pageEnd(items, start);
    }
  }

  if (to !== undefined) end = turnEnd(items, indexOf(items, to));

  const shown = items
    .slice(start, end)
    .filter(
      (item) =>
        after === 0 ||
        item.event_id > after ||
        (item.kind === "message" && (item.files_event_id ?? 0) > after),
    );

  const first = older && start > 0 ? pageStart(items, start) : start;
  const last = newer && end < items.length ? pageEnd(items, end) : end;

  return {
    items: shown,
    ...(first < start && { earlier: items.slice(first, start) }),
    ...(first > 0 && { older: true as const }),
    ...(last > end && { later: items.slice(end, last) }),
    ...(last < items.length && { newer: true as const }),
  };
}
