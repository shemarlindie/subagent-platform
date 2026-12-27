/**
 * Replays the migrations in a temporary SQLite database. Drizzle Kit compares
 * a snapshot of that database with the feature schemas. Only the generated
 * SQL goes into the checkout.
 */
import { once } from "node:events";
import {
  globSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";

import { readMigrationFiles } from "drizzle-orm/migrator";

import {
  migrationsFolder,
  openDatabase,
} from "../src/core/service/platform/database/database.ts";
import { installRoot } from "../src/core/service/platform/service/runtime.ts";

// Resolve Kit's schema glob in the checkout that owns the migrations.
process.chdir(installRoot);

const { values } = parseArgs({
  options: {
    name: { type: "string" },
    custom: { type: "boolean" },
    hints: { type: "string" },
    check: { type: "boolean" },
  },
});

const { name, custom, hints, check } = values;

if (check && (name !== undefined || custom || hints !== undefined)) {
  throw new Error("Use --check on its own.");
}

if (!check && !/^[\w-]+$/.test(name ?? "")) {
  throw new Error("Give --name a short name like add-priority.");
}

if (custom && hints !== undefined) {
  throw new Error("Only schema changes use --hints.");
}

const [snapshot] = globSync("migrations/*/snapshot.json");

if (snapshot) {
  throw new Error(`Remove ${snapshot} and keep only the SQL.`);
}

/** Give each migration a distinct second so name sorting can't put a backfill first. */
function writeMigration(sql) {
  const last = readMigrationFiles({ migrationsFolder }).at(-1);
  const date = new Date(Math.max(Date.now(), last.folderMillis + 1000));
  const stamp = date.toISOString().slice(0, 19).replace(/\D/g, "");
  const folder = join(migrationsFolder, `${stamp}_${name}`);
  const file = join(folder, "migration.sql");
  mkdirSync(folder);
  writeFileSync(file, sql);
  console.log(relative(process.cwd(), file));
}

/** Show both choices using the table or column names Drizzle found. */
function showHints(unresolved) {
  console.error(
    "Choose one hint per change. Replace <old_name> when renaming.\n" +
      `Pass the hints in one array to npm run db:generate -- --name ${name ?? "schema-change"}`,
  );

  for (const { kind, entity } of unresolved) {
    const from = entity.with(-1, "<old_name>");
    const rename = { type: "rename", kind, from, to: entity };
    const create = { type: "create", kind, entity };

    console.error(`\n${kind} ${entity.join(".")}`);
    console.error(`  Rename  --hints '${JSON.stringify([rename])}'`);
    console.error(`  Create  --hints '${JSON.stringify([create])}'`);
  }
}

/**
 * Kit keeps SQLite open and can exit with code 0 on duplicate names.
 * Wait for the worker to release the database and require a result.
 */
async function diffSchema(dir) {
  const url = join(dir, "base.sqlite");
  openDatabase(url).close();

  const worker = new Worker(new URL("./diff-schema.mjs", import.meta.url), {
    workerData: {
      url,
      out: join(dir, "drizzle"),
      hints: hints === undefined ? undefined : JSON.parse(hints),
    },
  });

  let result;

  worker.once("message", (message) => {
    result = message;
  });

  await once(worker, "exit");

  if (!result) {
    throw new Error(
      "Drizzle Kit exited without a result. Check for duplicate table, column or index names.",
    );
  }

  return result;
}

if (custom) {
  writeMigration("");
} else {
  using work = mkdtempDisposableSync(join(tmpdir(), "subagent-migrations-"));
  const result = await diffSchema(work.path);

  if (result.status === "no_changes") {
    console.log("Schema is up to date.");
  } else if (result.status === "missing_hints") {
    showHints(result.unresolved);
    process.exitCode = 1;
  } else if (result.status !== "ok") {
    throw new Error(JSON.stringify(result, null, 2));
  } else {
    const sql = readFileSync(result.migration_path, "utf8");

    if (check) {
      console.error("The schema has changes that need a migration.");
      console.error(sql);
      process.exitCode = 1;
    } else {
      writeMigration(sql);
    }
  }
}
