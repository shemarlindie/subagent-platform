import { and, eq, inArray } from "drizzle-orm";
import { createSelectSchema } from "drizzle-orm/zod";

import type { TurnChanges } from "../../../shared/changes/turn-changes.ts";
import type { ConversationEntry } from "../../../shared/tasks/conversation/messages.ts";
import type { Database } from "../../platform/database/database.ts";
import { checkStored } from "../../platform/database/decode.ts";
import { taskKey } from "../tasks/storage/schema.ts";
import { turnFiles } from "./schema.ts";

const rowSchema = createSelectSchema(turnFiles);

/** The recorded edits of each of these turns that has any. */
export function turnChanges(
  database: Database,
  taskId: string,
  turns: number[],
) {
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

  return new Map(
    [...Map.groupBy(rows, (row) => row.turn)].map(([turn, files]) => [
      turn,
      summarize(taskId, files),
    ]),
  );
}

/** Read only the visible replies and turns that ended without a reply. */
export function attachTurnChanges(
  database: Database,
  taskId: string,
  results: ConversationEntry[],
) {
  if (!results.length) return;

  const changes = turnChanges(
    database,
    taskId,
    results.map((m) => m.turn),
  );

  for (const result of results) {
    const edits = changes.get(result.turn);
    if (edits) result.changes = edits;
  }
}

function summarize(taskId: string, rows: (typeof turnFiles.$inferSelect)[]) {
  const summary: TurnChanges = { files: [], additions: 0, deletions: 0 };

  for (const row of rows) {
    checkStored(rowSchema, row, `turn file ${taskId}/${row.turn}/${row.path}`);
    const { path, source, status, additions, deletions, no_git } = row;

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

  return summary;
}
