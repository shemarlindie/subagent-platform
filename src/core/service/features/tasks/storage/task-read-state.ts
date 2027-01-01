import { and, eq, sql } from "drizzle-orm";

import type {
  ReadChange,
  ReadResult,
} from "../../../../shared/tasks/conversation/unread.ts";
import { tasks } from "./schema.ts";
import type { Store } from "./store.ts";
import { readFields } from "./task-rows.ts";

/**
 * Marks an owner's tasks read or unread in one transaction. A read covers
 * events through the one it names, so later replies stay unread, and never
 * moves the read point back. Marking a task unread can.
 */
export function setTasksRead(
  store: Store,
  owner: string,
  changes: ReadChange[],
): ReadResult {
  return store.transaction(() => {
    const result: ReadResult = { tasks: [], skipped: [] };

    for (const { task_id, read, event_id } of changes) {
      const upTo = (id: number) => Math.min(id, store.lastEventId(task_id));

      const through = read
        ? sql`max(${tasks.last_read_event_id}, ${upTo(event_id)})`
        : event_id && upTo(event_id - 1);

      const state = store.database.orm
        .update(tasks)
        .set({ marked_unread: !read, last_read_event_id: through })
        .where(and(eq(tasks.id, task_id), eq(tasks.owner, owner)))
        .returning(readFields)
        .get();

      if (state) result.tasks.push({ task_id, ...state });
      else result.skipped.push(task_id);
    }

    if (result.tasks.length) store.markChanged(owner);

    return result;
  });
}
