import { sql } from "drizzle-orm";

import { matchesSearch } from "../../../../shared/tasks/task-list.ts";
import type { Database } from "../../../platform/database/database.ts";
import { bodyField, tasks } from "./schema.ts";

/** The SQL function `searchMatch` calls, registered by `registerTaskSearch`. */
const SEARCH_FUNCTION = "task_matches_search";

/** The shortest search the trigram index in `task_search` can match. */
const INDEXED_SEARCH_LENGTH = 3;

/**
 * Prepares the connection for task list searches, which match as the panel's
 * `matchesSearch` does. Registers the SQL function shorter searches use, and
 * creates the temporary table longer ones fill from the full-text index.
 */
export function registerTaskSearch(database: Database) {
  database.client.exec(
    "create temp table if not exists task_search_hits (key integer primary key)",
  );

  database.client.function(
    SEARCH_FUNCTION,
    { deterministic: true },
    (id, title, description, workerProfile, repository, branch, search) =>
      Number(
        matchesSearch(
          {
            id: String(id),
            title: title as string | null,
            description: description as string | null,
            worker_profile: workerProfile as string | null,
            repository: String(repository),
            checkout_branch: branch as string | null,
          },
          String(search),
        ),
      ),
  );
}

/** Whether the full-text index can match a search. */
const indexed = (search: string) => [...search].length >= INDEXED_SEARCH_LENGTH;

/** Selects the keys of the tasks whose searched text contains `search`. */
const searchHits = (search: string) =>
  sql`select rowid from task_search where task_search match ${`"${search.replaceAll('"', '""')}"`}`;

/** Whether a task matches a task list search. */
export const searchMatch = (search: string) =>
  indexed(search)
    ? sql<number>`(${tasks.key} in (${searchHits(search)}))`
    : sql<number>`${sql.raw(SEARCH_FUNCTION)}(${tasks.id}, ${bodyField("title")}, ${bodyField("description")}, ${bodyField("worker_profile")}, ${tasks.repository}, ${bodyField("checkout_branch")}, ${search})`;

/**
 * `searchMatch` for a read that runs several queries. It matches the index once
 * and replaces the stored search hits, which last until the next such read. The
 * unary plus keeps the planner on the task list indexes, since it has no
 * statistics for the temporary table.
 */
export function storedSearchMatch(orm: Database["orm"], search: string) {
  if (!indexed(search)) return searchMatch(search);

  orm.run(sql`delete from temp.task_search_hits`);
  orm.run(sql`insert into temp.task_search_hits ${searchHits(search)}`);

  return sql<number>`(+${tasks.key} in temp.task_search_hits)`;
}
