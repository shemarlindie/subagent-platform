import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { area, changedLines, checkouts } from "./checkout.mjs";
import { symbols } from "./symbols.mjs";

const { values } = parseArgs({
  options: { base: { type: "string" }, all: { type: "boolean" } },
});

if (values.all && values.base !== undefined) {
  throw new Error("Choose --all or --base");
}

const target = values.base ?? "origin/main";
if (!target) throw new Error("Missing audit base");
const directory = resolve(".subagent-platform/audit");
mkdirSync(directory, { recursive: true });
const output = mkdtempSync(join(directory, "run-"));
const temp = mkdtempSync(join(output, "temp-"));

function save(name, data) {
  const path = join(output, name + ".json");
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
  console.log(path);
}

function knip(root, shipped) {
  const args = [
    "node_modules/knip/bin/knip.js",
    "--reporter",
    "json",
    "--no-progress",
    "--no-exit-code",
  ];

  if (shipped) {
    args.push(
      "--production",
      "--include-entry-exports",
      "-c",
      resolve("scripts/audit/shipped.json"),
      "--include",
      "files,exports,types,nsExports,nsTypes,enumMembers,namespaceMembers",
    );
  }

  const report = JSON.parse(
    execFileSync(process.execPath, args, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    }),
  );

  if (!Array.isArray(report.issues)) throw new Error("Invalid Knip report");

  return report.issues;
}

function candidates(tree) {
  const findings = symbols(tree);

  for (const { file, ...groups } of knip(tree.root, true)) {
    if (file.endsWith(".generated.ts")) continue;

    for (const [kind, items] of Object.entries(groups)) {
      for (const item of items) {
        findings.push({
          file,
          line: item.line ?? 1,
          name: item.name ?? file,
          issue: "unshipped " + kind,
        });
      }
    }
  }

  return findings;
}

function key({ file, name, issue }) {
  return JSON.stringify([file, name, issue]);
}

function audit() {
  const { base, current, previous } = checkouts(
    temp,
    values.all ? undefined : target,
  );

  const touched = changedLines(previous, current);
  const existing = new Set(previous ? candidates(previous).map(key) : []);

  function status(item) {
    if (!previous) return "all";
    if (!existing.has(key(item))) return "new";

    return touched(item.file, item.line) ? "touched" : "existing";
  }

  const findings = candidates(current).map((item) => ({
    ...item,
    area: area(item.file),
    status: status(item),
  }));

  const violations = knip(current.root, false);
  save("knip", violations);

  if (violations.length) {
    console.error("Knip violations", violations);
    process.exitCode = 1;
  }

  save("unused", findings);
  const summary = [base ? "Merge base " + base : "Whole repository"];

  for (const status of previous ? ["new", "touched"] : ["all"]) {
    const rows = findings.filter((item) => item.status === status);
    summary.push("", `${status} candidates (${rows.length})`);

    for (const row of rows) {
      summary.push(
        `${row.area} ${row.file}:${row.line} ${row.name} ${row.issue}`,
      );
    }
  }

  const path = join(output, "summary.txt");
  writeFileSync(path, summary.join("\n") + "\n");
  console.log(summary.slice(0, 25).join("\n"), "\n" + path);
}

try {
  audit();
} finally {
  rmSync(temp, { recursive: true, force: true });
}

execFileSync(process.execPath, [process.env.npm_execpath, "run", "lint"], {
  stdio: "inherit",
});

for (const project of ["service", "panel", "mod", "test"]) {
  execFileSync(
    process.execPath,
    [
      "node_modules/typescript/bin/tsc",
      "-p",
      `tsconfig.${project}.json`,
      "--noEmit",
      "--noUnusedLocals",
      "--noUnusedParameters",
      "--allowUnreachableCode",
      "false",
      "--allowUnusedLabels",
      "false",
    ],
    { stdio: "inherit" },
  );
}
