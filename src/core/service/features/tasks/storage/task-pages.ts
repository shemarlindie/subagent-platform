import { hash } from "node:crypto";

import { and, eq, isNotNull, sql } from "drizzle-orm";

import { MISSING_CHECKOUTS } from "../../../../shared/projects/project-key.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { bodyField, openRequest, taskInputRequests, tasks } from "./schema.ts";
import type { Store } from "./store.ts";
import {
  at,
  newestFirst,
  position,
  readFields,
  taskFilters,
  type TaskFilters,
} from "./task-rows.ts";

type Place = { created_at: string; key: number };

/** A cursor for the tasks after `place`. Its digest covers the place and the filters. */
function encodeCursor(filters: TaskFilters, { created_at, key }: Place) {
  const place = `${key}.${created_at}`;
  const digest = hash("sha256", JSON.stringify([filters, place]), "base64url");

  return `${place}.${digest}`;
}

/** The place a cursor continues from, once its digest fits the filters. */
function decodeCursor(filters: TaskFilters, cursor: string): Place {
  const [, key, created_at = ""] = /^(\d+)\.(.+)\.[\w-]+$/.exec(cursor) ?? [];

  const place = { created_at, key: Number(key) };

  if (encodeCursor(filters, place) !== cursor) {
    throw new Error(
      "The cursor is invalid or belongs to a read with other filters. Repeat the filters it came from, or start again without a cursor.",
    );
  }

  return place;
}

/**
 * The IDs of one page of the tasks matching `filters`, newest first, after the
 * page whose `next_cursor` is `cursor`. A task's place never changes, so pages
 * neither repeat nor skip tasks that keep matching.
 */
export function taskPage(
  store: Store,
  owner: string,
  filters: TaskFilters,
  { cursor, limit }: { cursor?: string; limit: number },
) {
  const after =
    cursor === undefined ? undefined : decodeCursor(filters, cursor);

  // One more than the page shows whether another follows.
  const rows = store.reads.rows("task_page", () =>
    store.database.orm
      .select({ id: tasks.id, created_at: tasks.created_at, key: tasks.key })
      .from(tasks)
      .where(
        and(
          taskFilters(owner, filters),
          after && sql`${position} < ${at(after)}`,
        ),
      )
      .orderBy(newestFirst)
      .limit(limit + 1)
      .all(),
  );

  const page = rows.slice(0, limit);
  const last = page.at(-1);

  return {
    ids: page.map((row) => row.id),
    ...(last &&
      rows.length > limit && {
        next_cursor: encodeCursor(filters, last),
      }),
  };
}

/**
 * What identifies each task, when it last changed and what it waits on,
 * without its request or replies. Newest first, with unset fields left out.
 */
export function compactTasks(store: Store, owner: string, ids: string[]) {
  return store.reads
    .rows("task_list", () =>
      store.database.orm
        .select({
          id: tasks.id,
          title: bodyField("title").mapWith(String),
          status: sql<Task["status"]>`${tasks.status}`,
          waiting_reason: tasks.waiting_reason,
          error_code: tasks.error_code,
          provider: tasks.provider,
          worker_profile: bodyField("worker_profile").mapWith(String),
          repository: tasks.repository,
          project: tasks.project,
          updated_at: bodyField("updated_at").mapWith(String),
          pending_input: taskInputRequests.kind,
          blocked:
            sql`${tasks.status} = 'completed' and ${tasks.turn_blocked_on_owner} is ${tasks.current_turn}`.mapWith(
              Boolean,
            ),
          unread: readFields.unread,
          pinned: isNotNull(tasks.pin_position).mapWith(Boolean),
          archived_at: tasks.archived_at,
        })
        .from(tasks)
        .leftJoin(
          taskInputRequests,
          and(eq(taskInputRequests.task_key, tasks.key), openRequest),
        )
        .where(taskFilters(owner, { ids }))
        .orderBy(newestFirst)
        .all(),
    )
    .map(({ project, ...task }) =>
      Object.fromEntries(
        Object.entries({
          ...task,
          // Left out when the task's checkout is the main one.
          project:
            project === task.repository ? null : (project ?? MISSING_CHECKOUTS),
        }).filter(([, value]) => value !== null && value !== false),
      ),
    );
}
