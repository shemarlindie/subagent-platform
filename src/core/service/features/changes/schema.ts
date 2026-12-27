import {
  foreignKey,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

import { tasks, taskTurns } from "../tasks/storage/schema.ts";

export const fileChanges = sqliteTable(
  "file_changes",
  {
    task_key: integer()
      .notNull()
      .references(() => tasks.key, { onDelete: "cascade" }),
    scope: text({ enum: ["task", "turn"] }).notNull(),
    path: text().notNull(),
    hunks: text().notNull(),
    created: integer({ mode: "boolean" }).notNull(),
    deleted: integer({ mode: "boolean" }).notNull(),
    source: text({ enum: ["tool", "command"] }).notNull(),
    incomplete: integer({ mode: "boolean" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.task_key, t.scope, t.path] })],
);

/** Net edits for one turn. The empty path marks commands with unknown effects. */
export const turnFiles = sqliteTable(
  "turn_files",
  {
    task_key: integer().notNull(),
    turn: integer().notNull(),
    path: text().notNull(),
    status: text({ enum: ["added", "modified", "deleted"] }).notNull(),
    source: text({ enum: ["tool", "command"] }).notNull(),
    /** Both counts are null when this file could not be recorded precisely. */
    additions: integer(),
    deletions: integer(),
    /** Only a command marker can carry its originating turn's Git context. */
    no_git: integer({ mode: "boolean" }),
  },
  (t) => [
    primaryKey({ columns: [t.task_key, t.turn, t.path] }),
    foreignKey({
      columns: [t.task_key, t.turn],
      foreignColumns: [taskTurns.task_key, taskTurns.turn],
    }).onDelete("cascade"),
  ],
);
