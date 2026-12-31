import { and, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import { z } from "zod";

import { MISSING_CHECKOUTS } from "../../../../shared/projects/project-key.ts";
import type { TurnTokens } from "../../../../shared/tasks/model.ts";
import { decodeStored } from "../../../platform/database/decode.ts";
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

const count = z.number().nonnegative();

const storedTokens = z.object({
  input: count,
  cache_read: count,
  cache_write: count,
  output: count,
  partial: z.literal(true).optional(),
});

const allTokens = (tokens: TurnTokens) =>
  tokens.input + tokens.cache_read + tokens.cache_write + tokens.output;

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

  const rows = store.reads.rows("task_usage", () =>
    store.database.orm
      .select({
        task_id: tasks.id,
        title: bodyField("title").mapWith(String),
        provider: tasks.provider,
        project: sql<string>`coalesce(${tasks.project}, ${MISSING_CHECKOUTS})`,
        at,
        outcome: taskTurns.outcome,
        runtime_ms: taskTurns.runtime_ms,
        cost_usd: taskTurns.cost_usd,
        turn: taskTurns.turn,
        tokens: sql<string | null>`${taskTurns.tokens}`,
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

  return rows.map((row) => ({
    ...row,
    tokens:
      row.tokens === null
        ? undefined
        : decodeStored(
            storedTokens,
            row.tokens,
            `tokens of task ${row.task_id} turn ${row.turn}`,
          ),
  }));
}

/**
 * Adds up what the turns recorded and counts those with gaps. A worker that
 * stops early can report zero tokens or cost for work it did, so a turn with
 * zero counts as one without a measurement.
 */
function total(turns: Turn[]) {
  const sum = (value: (turn: Turn) => number | null | undefined) =>
    turns.reduce((all, turn) => all + (value(turn) ?? 0), 0);

  const matching = (matches: (turn: Turn) => boolean) =>
    turns.filter(matches).length;

  const tokens = {
    input: sum((turn) => turn.tokens?.input),
    cache_read: sum((turn) => turn.tokens?.cache_read),
    cache_write: sum((turn) => turn.tokens?.cache_write),
    output: sum((turn) => turn.tokens?.output),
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
      interrupted_turns: matching((turn) => turn.outcome === "interrupted"),
      unfinished_turns: matching((turn) => turn.outcome === null),
      turns_with_partial_tokens: matching(
        (turn) => !!turn.tokens?.partial && allTokens(turn.tokens) > 0,
      ),
      turns_without_tokens: matching(
        (turn) => !turn.tokens || !allTokens(turn.tokens),
      ),
      turns_without_cost: matching((turn) => !turn.cost_usd),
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
