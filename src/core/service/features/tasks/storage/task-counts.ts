import { count, sql } from "drizzle-orm";

import type { Task } from "../../../../shared/tasks/model.ts";
import { archived, tasks } from "./schema.ts";
import type { Store } from "./store.ts";
import { taskFilters, type TaskFilters } from "./task-rows.ts";

/** How many tasks match a list's filters. Groups without tasks are left out. */
interface TaskCounts {
  total: number;
  by_status: Partial<Record<Task["status"], number>>;
  by_archive: Partial<Record<"unarchived" | "archived", number>>;
}

/** Counts the tasks `store.list` would return, without reading them. */
export function countTasks(
  store: Store,
  owner: string,
  filters: TaskFilters,
): TaskCounts {
  const groups = store.reads.rows("task_counts", () =>
    store.database.orm
      .select({
        status: sql<Task["status"]>`${tasks.status}`,
        archived,
        size: count(),
      })
      .from(tasks)
      .where(taskFilters(owner, filters))
      .groupBy(tasks.status, archived)
      .all(),
  );

  const counts: TaskCounts = { total: 0, by_status: {}, by_archive: {} };
  const { by_status, by_archive } = counts;

  for (const { status, archived, size } of groups) {
    const archive = archived ? "archived" : "unarchived";
    counts.total += size;
    by_status[status] = (by_status[status] ?? 0) + size;
    by_archive[archive] = (by_archive[archive] ?? 0) + size;
  }

  return counts;
}
