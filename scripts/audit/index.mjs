import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { area, changedLines, checkouts } from "./checkout.mjs";
import { duplicates } from "./duplicates.mjs";
import { comparison, summary } from "./summary.mjs";
import { symbols } from "./symbols.mjs";

const { values } = parseArgs({
  options: {
    deep: { type: "boolean" },
    base: { type: "string" },
    all: { type: "boolean" },
  },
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
  const prior = previous ? candidates(previous) : [];
  const existing = new Set(prior.map(key));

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
    console.error("Knip violations", JSON.stringify(violations));
    process.exitCode = 1;
  }

  save("unused", findings);

  const reports = duplicates(
    { previous, current },
    temp,
    values.deep ? 10 : 20,
    touched,
  );

  for (const [group, report] of Object.entries(reports)) save(group, report);

  // Knip groups multiple violations under a single file.
  const count = violations.flatMap(({ file, owners, ...groups }) =>
    Object.values(groups).flat(),
  ).length;

  const impact = comparison(reports, prior.length, findings.length, count);
  const lines = summary(base, findings, reports, impact.markdown);
  const path = join(output, "summary.txt");
  writeFileSync(path, lines.join("\n") + "\n");
  console.log(lines.slice(0, 25).join("\n"), "\n" + path);

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, impact.markdown + "\n");
  }

  if (base && process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      "metrics=" + JSON.stringify(impact.metrics) + "\n",
    );
  }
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
