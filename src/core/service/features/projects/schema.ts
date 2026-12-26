import {
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export const projectRoots = sqliteTable("project_roots", {
  path: text().primaryKey(),
  kind: text().notNull(),
  name: text(),
  revision: text(),
});

export const projectApprovals = sqliteTable(
  "project_approvals",
  {
    owner: text().notNull(),
    provider: text().notNull(),
    repository: text().notNull(),
    id: text().notNull(),
    identity: text().notNull(),
    main: text(),
    servers: integer({ mode: "boolean" }).notNull(),
    version: text().notNull(),
  },
  (row) => [primaryKey({ columns: [row.owner, row.provider, row.repository] })],
);
