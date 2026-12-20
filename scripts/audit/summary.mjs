import { stripVTControlCharacters, styleText } from "node:util";

function location({ file, start, end, changed }) {
  return `${changed ? "*" : ""}${file}:${start}-${end}`;
}

/** Keep old matches out of the first pass through new findings. */
export function details({ base, findings, reports }) {
  const lines = ["", base ? "Merge base " + base : "Whole repository"];

  for (const status of base ? ["new", "touched"] : ["all"]) {
    const rows = findings.filter((item) => item.status === status);
    lines.push("", `${status} unused-code candidates (${rows.length})`);

    for (const row of rows) {
      lines.push(
        `${row.area} ${row.file}:${row.line} ${row.name} ${row.issue}`,
      );
    }

    for (const [group, { pairs }] of Object.entries(reports)) {
      const matches = pairs.filter((pair) => pair.status === status);
      lines.push("", `${status} ${group} pairs (${matches.length})`);

      for (const [operation, items] of Map.groupBy(
        matches,
        (pair) => pair.operation,
      )) {
        lines.push(operation);

        for (const pair of items) {
          lines.push("  " + pair.spans.map(location).join(" and "));
        }
      }
    }
  }

  return lines;
}

const labels = [
  "Duplicated lines",
  "Duplication rate",
  "Pairs",
  "Largest match (lines)",
  "Scanned lines",
  "Files",
];

function values({ totals, largest }) {
  return [
    totals.duplicatedLines,
    totals.percentage,
    totals.clones,
    largest,
    totals.lines,
    totals.sources,
  ];
}

/** Subtract before rounding. The comment job accepts only numeric cells. */
function change(base, head, rate = false) {
  const format = (value) => (rate ? value.toFixed(2) : String(value));
  if (base === undefined) return [format(head)];
  let delta = format(head - base);
  if (Number(delta) === 0) delta = "0";
  if (Number(delta) > 0) delta = "+" + delta;

  return [format(base), format(head), delta];
}

function duplication(report) {
  const base = report.baseline && values(report.baseline);

  return values(report).map((value, i) => change(base?.[i], value, i === 1));
}

/** Count additions even when removals offset them in the totals. */
export function comparison({ implementation, tests }, prior, findings) {
  const isNew = (item) => item.status === "new";

  return {
    implementation: duplication(implementation),
    tests: duplication(tests),
    unused: change(prior, findings.length),
    newPairs:
      implementation.pairs.filter(isNew).length +
      tests.pairs.filter(isNew).length,
    newCandidates: findings.filter(isNew).length,
  };
}

function color(name, text) {
  return process.stdout.isTTY &&
    !process.env.GITHUB_ACTIONS &&
    process.env.NO_COLOR === undefined
    ? styleText(name, text)
    : text;
}

/** Keep the artifact and Actions summary plain, even from a color terminal. */
export function presentation(metrics, failed, terminal = false) {
  const snapshot = metrics?.unused.length === 1;
  let result = snapshot ? "Snapshot" : "Passed";
  if (failed) result = terminal ? color("red", "Failed") : "Failed";
  const title = "Code audit · " + result;
  const lines = [terminal ? title : "### " + title, ""];
  if (!metrics) return [...lines, "Comparison unavailable."].join("\n");

  if (!snapshot) {
    const review = !failed && (metrics.newPairs || metrics.newCandidates);

    lines.push(
      (review ? "Review recommended. " : "") +
        `New pairs: ${metrics.newPairs} · New unused-code candidates: ${metrics.newCandidates}`,
      "",
    );
  }

  function cell([base, head, delta], i) {
    const rate = i === 1;
    if (snapshot) return base + (rate ? "%" : "");
    if (rate) return `${base}% → ${head}% (${delta} pp)`;

    if (i < 4 && delta !== "0") {
      delta = terminal
        ? color(Number(delta) > 0 ? "yellow" : "green", delta)
        : "**" + delta + "**";
    }

    return `${base} → ${head} (${delta})`;
  }

  function row(label, code, tests) {
    if (!terminal) return `| ${label} | ${code} | ${tests} |`;
    const gap = Math.max(2, 32 - stripVTControlCharacters(code).length);

    return label.padEnd(24) + code + " ".repeat(gap) + tests;
  }

  lines.push(row("Metric", "Implementation", "Tests"));
  if (!terminal) lines.push("| --- | ---: | ---: |");

  labels.forEach((label, i) => {
    lines.push(
      row(label, cell(metrics.implementation[i], i), cell(metrics.tests[i], i)),
    );
  });

  lines.push("", "Unused-code candidates " + cell(metrics.unused, 0));

  if (!snapshot) {
    lines.push(
      "",
      "Rate changes use percentage points (pp) calculated before rounding.",
    );
  }

  return lines.join("\n");
}
