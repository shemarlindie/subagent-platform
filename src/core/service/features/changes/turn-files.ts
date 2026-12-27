import { and, eq, inArray } from "drizzle-orm";
import { createSelectSchema } from "drizzle-orm/zod";

import type { TurnChanges } from "../../../shared/changes/turn-changes.ts";
import type { ConversationMessage } from "../../../shared/tasks/conversation/messages.ts";
import type { TurnOutcome } from "../../../shared/tasks/conversation/turn-results.ts";
import type { Database } from "../../platform/database/database.ts";
import { checkStored } from "../../platform/database/decode.ts";
import { taskKey } from "../tasks/storage/schema.ts";
import { turnFiles } from "./schema.ts";

const rowSchema = createSelectSchema(turnFiles);

/** Reads only the requested turns of an authorized task, in path order. */
export function readTurnChanges(
  database: Database,
  taskId: string,
  turns: number[],
) {
  const result = new Map<number, TurnChanges>();
  if (!turns.length) return result;

  const rows = database.orm
    .select()
    .from(turnFiles)
    .where(
      and(
        eq(turnFiles.task_key, taskKey(taskId)),
        inArray(turnFiles.turn, turns),
      ),
    )
    .orderBy(turnFiles.turn, turnFiles.path)
    .all();

  for (const row of rows) {
    checkStored(rowSchema, row, `turn file ${taskId}/${row.turn}/${row.path}`);
    const { turn, path, source, status, additions, deletions, no_git } = row;
    let summary = result.get(turn);

    if (!summary) {
      summary = { files: [], additions: 0, deletions: 0 };
      result.set(turn, summary);
    }

    if (!path) {
      summary.unrecorded_commands = true;
      if (no_git !== null) summary.no_git = no_git;
      continue;
    }

    summary.files.push({
      path,
      status,
      source,
      additions,
      deletions,
      incomplete: additions === null,
    });

    summary.additions += additions ?? 0;
    summary.deletions += deletions ?? 0;
  }

  return result;
}

/** Attach file facts once, to the reply or to a turn that ended without one. */
export function attachTurnChanges(
  database: Database,
  taskId: string,
  entries: (ConversationMessage | TurnOutcome)[],
) {
  const results = entries.filter(
    (m) =>
      m.kind === "reply" || (m.kind === "outcome" && m.outcome !== "completed"),
  );

  const changes = readTurnChanges(
    database,
    taskId,
    results.map((m) => m.turn),
  );

  for (const result of results) {
    const summary = changes.get(result.turn);
    if (summary) result.changes = summary;
  }
}
