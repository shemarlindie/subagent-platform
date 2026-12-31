import { and, eq, gte, isNotNull, lt, sql } from "drizzle-orm";

import { MISSING_CHECKOUTS } from "../../../../shared/projects/project-key.ts";
import { bodyField, tasks, taskTurns } from "./schema.ts";
import type { Store } from "./store.ts";
import { nonZero } from "./task-list-rows.ts";
import { taskFilters, type TaskFilters } from "./task-rows.ts";

export const usageGroups = ["task", "project", "provider", "day"] as const;

interface UsagePeriod {
  /** Bounds on when turns started as ISO times in UTC, from the first up to the second. */
  since?: string;
  before?: string;
}

interface UsageGrouping {
  by: (typeof usageGroups)[number];
  limit: number;
  /** The IANA time zone that splits days, or this computer's. */
  timeZone?: string;
}

type Turn = ReturnType<typeof readTurns>[number];

/** The turns that started in the period, each with what its worker reported. */
function readTurns(
  store: Store,
  owner: string,
  filters: TaskFilters,
  { since, before }: UsagePeriod,
) {
  // A turn that failed before its worker started has only an end. One with
  // neither time did no work.
  const at = sql<string>`coalesce(${taskTurns.started_at}, ${taskTurns.ended_at})`;

  return store.reads.rows("task_usage", () =>
    store.database.orm
      .select({
        task_id: tasks.id,
        title: bodyField("title").mapWith(String),
        provider: tasks.provider,
        project: sql<string>`coalesce(${tasks.project}, ${MISSING_CHECKOUTS})`,
        at,
        runtime_ms: taskTurns.runtime_ms,
        cost_usd: taskTurns.cost_usd,
      })
      .from(tasks)
      .innerJoin(taskTurns, eq(taskTurns.task_key, tasks.key))
      .where(
        and(
          taskFilters(owner, filters),
          isNotNull(at),
          since === undefined ? undefined : gte(at, since),
          before === undefined ? undefined : lt(at, before),
        ),
      )
      .all(),
  );
}

/**
 * Adds up what the turns recorded and counts those missing a figure. A turn
 * without an end has no runtime. A worker that stops early can report zero
 * cost for work it did, so zero counts as missing.
 */
function total(turns: Turn[]) {
  const runtime = turns.reduce((sum, turn) => sum + (turn.runtime_ms ?? 0), 0);
  const unmeasured = turns.filter((turn) => turn.runtime_ms === null).length;
  const cost = turns.reduce((sum, turn) => sum + (turn.cost_usd ?? 0), 0);

  return {
    tasks: new Set(turns.map((turn) => turn.task_id)).size,
    turns: turns.length,
    ...(unmeasured < turns.length && { summed_runtime_ms: runtime }),
    ...(cost && { cost_usd: cost }),
    gaps: nonZero({
      turns_without_runtime: unmeasured,
      turns_without_cost: turns.filter((turn) => !turn.cost_usd).length,
    }),
  };
}

/** Splits turns into groups: days newest first, others by runtime. */
function rank(turns: Turn[], { by, limit, timeZone }: UsageGrouping) {
  // Swedish dates are ISO dates.
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone });

  const name = {
    task: (turn: Turn) => turn.task_id,
    project: (turn: Turn) => turn.project,
    provider: (turn: Turn) => turn.provider,
    day: (turn: Turn) => day.format(new Date(turn.at)),
  }[by];

  const groups = [...Map.groupBy(turns, name)]
    .map(([group, members]) => ({ group, members, usage: total(members) }))
    .sort((a, b) =>
      by === "day"
        ? b.group.localeCompare(a.group)
        : (b.usage.summed_runtime_ms ?? 0) - (a.usage.summed_runtime_ms ?? 0),
    );

  return {
    ...(by === "day" && { time_zone: day.resolvedOptions().timeZone }),
    groups: groups.slice(0, limit).map(({ group, members, usage }) => {
      if (by !== "task") return { [by]: group, ...usage };
      const task = members[0];

      return {
        task_id: group,
        title: task?.title,
        provider: task?.provider,
        project: task?.project,
        ...usage,
      };
    }),
    omitted_groups: Math.max(0, groups.length - limit),
  };
}

/**
 * What an owner's tasks used in a period, from the measurements recorded with
 * each turn. Reads no provider.
 */
export function taskUsage(
  store: Store,
  owner: string,
  filters: TaskFilters,
  period: UsagePeriod,
  grouping?: UsageGrouping,
) {
  const turns = readTurns(store, owner, filters, period);

  return { totals: total(turns), ...(grouping && rank(turns, grouping)) };
}
