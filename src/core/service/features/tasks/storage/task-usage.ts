import { and, eq, gt, gte, isNotNull, lt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import { MISSING_CHECKOUTS } from "../../../../shared/projects/project-key.ts";
import { bodyField, events, tasks, taskTurns } from "./schema.ts";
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

/** The sum of one count over a turn's worker results, zero without any. */
const counted = (field: string) =>
  sql`coalesce(sum(json_extract(${events.data}, ${`$.usage.${field}`})), 0)`.mapWith(
    Number,
  );

const allTokens = (
  counts: Pick<Turn, "input" | "cache_read" | "cache_write" | "output">,
) => counts.input + counts.cache_read + counts.cache_write + counts.output;

/**
 * The turns that started in the period, each with what its worker reported. A
 * turn can have several results, and a result belongs to the turn it arrived
 * in, even when a restart lost that turn's end.
 */
function readTurns(
  store: Store,
  owner: string,
  filters: TaskFilters,
  { since, before }: UsagePeriod,
) {
  const { orm } = store.database;
  const later = alias(taskTurns, "later");

  const nextStart = orm
    .select({ at: later.started_at })
    .from(later)
    .where(
      and(
        eq(later.task_key, taskTurns.task_key),
        gt(later.turn, taskTurns.turn),
        isNotNull(later.started_at),
      ),
    )
    .orderBy(later.turn)
    .limit(1);

  // A turn that failed before its worker started has only an end. One with
  // neither time did no work.
  const at = sql<string>`coalesce(${taskTurns.started_at}, ${taskTurns.ended_at})`;

  return store.reads.rows("task_usage", () =>
    orm
      .select({
        task_id: tasks.id,
        title: bodyField("title").mapWith(String),
        provider: tasks.provider,
        project: sql<string>`coalesce(${tasks.project}, ${MISSING_CHECKOUTS})`,
        at,
        outcome: taskTurns.outcome,
        runtime_ms: taskTurns.runtime_ms,
        cost_usd: taskTurns.cost_usd,
        input: counted("input_tokens"),
        cache_read: counted("cache_read_input_tokens"),
        cache_write: counted("cache_creation_input_tokens"),
        output: counted("output_tokens"),
      })
      .from(tasks)
      .innerJoin(taskTurns, eq(taskTurns.task_key, tasks.key))
      .leftJoin(
        events,
        and(
          eq(events.task_key, tasks.key),
          eq(events.type, "agent.completed"),
          gte(events.timestamp, taskTurns.started_at),
          sql`coalesce(${events.timestamp} < (${nextStart}), true)`,
        ),
      )
      .where(
        and(
          taskFilters(owner, filters),
          isNotNull(at),
          since === undefined ? undefined : gte(at, since),
          before === undefined ? undefined : lt(at, before),
        ),
      )
      .groupBy(taskTurns.task_key, taskTurns.turn)
      .all(),
  );
}

/**
 * Adds up what the turns recorded and counts those with gaps. A worker that
 * stops early can report zero tokens or cost for work it did, so a turn with
 * zero counts as one without a measurement.
 */
function total(turns: Turn[]) {
  const sum = (value: (turn: Turn) => number | null) =>
    turns.reduce((all, turn) => all + (value(turn) ?? 0), 0);

  const count = (matches: (turn: Turn) => boolean) =>
    turns.filter(matches).length;

  const tokens = {
    input: sum((turn) => turn.input),
    cache_read: sum((turn) => turn.cache_read),
    cache_write: sum((turn) => turn.cache_write),
    output: sum((turn) => turn.output),
  };

  const tokenCount = allTokens(tokens);
  const cost = sum((turn) => turn.cost_usd);

  return {
    tasks: new Set(turns.map((turn) => turn.task_id)).size,
    turns: turns.length,
    ...(turns.some((turn) => turn.runtime_ms !== null) && {
      summed_runtime_ms: sum((turn) => turn.runtime_ms),
    }),
    ...(tokenCount && { tokens: { total: tokenCount, ...tokens } }),
    ...(cost && { cost_usd: cost }),
    gaps: nonZero({
      interrupted_turns: count((turn) => turn.outcome === "interrupted"),
      unfinished_turns: count((turn) => turn.outcome === null),
      turns_without_tokens: count((turn) => !allTokens(turn)),
      turns_without_cost: count((turn) => !turn.cost_usd),
    }),
  };
}

/** Splits turns into groups: days newest first, others by tokens. */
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
        : (b.usage.tokens?.total ?? 0) - (a.usage.tokens?.total ?? 0) ||
          b.usage.turns - a.usage.turns,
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
