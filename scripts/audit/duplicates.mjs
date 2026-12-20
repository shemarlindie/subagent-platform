import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { runJscpd } from "jscpd";
import ts from "typescript-api";

import { area } from "./checkout.mjs";

/** Mask whole static declarations without moving adjacent code or dynamic imports. */
function maskImports(file, text) {
  if (!/\.[cm]?[jt]sx?$/.test(file) || !text.includes("import")) return text;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  let cursor = 0;
  let result = "";

  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) &&
      !ts.isImportEqualsDeclaration(statement)
    ) {
      continue;
    }

    const start = statement.getStart(source);

    result +=
      text.slice(cursor, start) +
      text.slice(start, statement.end).replace(/[^\r\n]/g, " ");

    cursor = statement.end;
  }

  return result + text.slice(cursor);
}

function scan(tree, folder, baseline, update, tokens) {
  const cwd = join(folder, "files");
  mkdirSync(cwd, { recursive: true });

  for (const file of tree.files) {
    if (/\.(?:generated|d)\.ts$/.test(file)) continue;
    const dest = join(cwd, file);
    mkdirSync(dirname(dest), { recursive: true });

    writeFileSync(
      dest,
      maskImports(file, readFileSync(join(tree.root, file), "utf8")),
    );
  }

  const args = [
    "--mode",
    "weak",
    "--min-lines",
    "2",
    "--min-tokens",
    String(tokens),
    "--cross-formats",
    "typescript,tsx",
    "--no-gitignore",
    "--fail-on-empty",
    "--reporters",
    "json",
    "--output",
    folder,
  ];

  if (baseline) args.push("--baseline", baseline);
  if (update) args.push("--update-baseline");
  const result = runJscpd([...args, "."], { cwd, encoding: "utf8" });
  if (result.error) throw result.error;

  if (result.status !== 0) {
    throw new Error(`jscpd failed: ${result.stderr || result.stdout}`);
  }

  const report = JSON.parse(
    readFileSync(join(folder, "jscpd-report.json"), "utf8"),
  );

  if (!report.statistics.total.sources) throw new Error("Empty jscpd scan");

  const largest = report.duplicates.reduce(
    (max, pair) => Math.max(max, pair.lines),
    0,
  );

  return {
    stats: { totals: report.statistics.total, largest },
    duplicates: report.duplicates,
  };
}

/** Use the first call or first code line as a review heading, never as a match key. */
function operation(fragment) {
  return (
    fragment.match(/\b([\w.]+)\s*\(/)?.[1] ??
    fragment.trim().split("\n")[0].slice(0, 80)
  );
}

/** Scan implementation and tests separately for new and edited duplicate pairs. */
export function duplicates({ previous, current }, temp, tokens, touched) {
  const reports = {};

  for (const group of ["implementation", "tests"]) {
    const baseline = previous && join(temp, group + ".json");

    function run(tree, revision) {
      const files = [...tree.files].filter(
        (file) => (area(file) === "test") === (group === "tests"),
      );

      return scan(
        { root: tree.root, files },
        join(temp, group, revision),
        baseline,
        revision === "base",
        tokens,
      );
    }

    // Let jscpd match fingerprints before checking which spans changed.
    const baselineStats = previous && run(previous, "base").stats;
    const { stats, duplicates } = run(current, "head");
    const pairs = [];

    for (const { firstFile, secondFile, fragment, isNew } of duplicates) {
      const spans = [firstFile, secondFile].map(({ name, start, end }) => ({
        file: name,
        start,
        end,
        changed: touched(name, start, end),
      }));

      // A deletion can create a match without adding a line to either span.
      if (previous && !isNew && !spans.some((span) => span.changed)) continue;
      const status = isNew ? "new" : "touched";

      pairs.push({
        operation: operation(fragment),
        status: previous ? status : "all",
        spans,
      });
    }

    reports[group] = { baseline: baselineStats, ...stats, pairs };
  }

  return reports;
}
