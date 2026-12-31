import { count } from "drizzle-orm";

import { tasks } from "./schema.ts";
import type { Store } from "./store.ts";
import { nonZero } from "./task-list-rows.ts";
import { taskFilters, type TaskFilters } from "./task-rows.ts";

/**
 * Counts the tasks `store.list` would return, without loading them. Statuses
 * and archive states without tasks are left out.
 */
export function countTasks(store: Store, owner: string, filters: TaskFilters) {
  const statuses = store.reads.measure("task_counts", () =>
    store.database.orm
      .select({
        status: tasks.status,
        total: count(),
        archived: count(tasks.archived_at),
      })
      .from(tasks)
      .where(taskFilters(owner, filters))
      .groupBy(tasks.status)
      .all(),
  );

  let total = 0;
  let archived = 0;

  for (const group of statuses) {
    total += group.total;
    archived += group.archived;
  }

  return {
    total,
    by_status: Object.fromEntries(statuses.map((s) => [s.status, s.total])),
    by_archive: nonZero({ unarchived: total - archived, archived }),
  };
}
