import { and, eq, gt, gte, inArray, lte, max, sql } from "drizzle-orm";

import { MESSAGE_EVENTS } from "../../../../shared/tasks/conversation/messages.ts";
import type { Database } from "../../../platform/database/database.ts";
import { readEvents } from "./event-records.ts";
import { events, taskKey } from "./schema.ts";

/**
 * Skip rebuilding Chat when no chat event follows the cursor.
 */
export function chatEvents(orm: Database["orm"], id: string, after = 0) {
  const chat = eq(events.chat, true);

  if (after > 0) {
    const newest = orm
      .select({ id: max(events.id) })
      .from(events)
      .where(and(eq(events.task_key, taskKey(id)), chat))
      .get();

    if ((newest?.id ?? 0) <= after) return [];
  }

  return readEvents(orm, id, chat);
}

/**
 * A parent poll needs the start of the turn at its cursor to fold SDK text
 * into the reply. Reach further back only for a late edit to an earlier turn.
 */
export function conversationEvents(
  orm: Database["orm"],
  id: string,
  after: number,
) {
  const messages = and(
    eq(events.chat, true),
    inArray(events.type, [
      ...MESSAGE_EVENTS,
      "task.interrupted",
      "agent.input_required",
    ]),
  );

  const fresh = readEvents(orm, id, and(messages, gt(events.id, after)));
  if (!after || !fresh.length) return fresh;
  let earliest: number | undefined;

  for (const { view } of fresh) {
    if (view.kind === "known" && view.type === "task.files_updated") {
      earliest = Math.min(earliest ?? Infinity, view.data.service_turn);
    }
  }

  const start = orm
    .select({ id: max(events.id) })
    .from(events)
    .where(
      and(
        eq(events.task_key, taskKey(id)),
        eq(events.type, "task.started"),
        lte(events.id, after),
        earliest !== undefined
          ? sql`case when json_valid(${events.data}) then json_extract(${events.data}, '$.turn') end <= ${earliest}`
          : undefined,
      ),
    )
    .get();

  const context = readEvents(
    orm,
    id,
    and(messages, gte(events.id, start?.id ?? 0), lte(events.id, after)),
  );

  return [...context, ...fresh];
}
