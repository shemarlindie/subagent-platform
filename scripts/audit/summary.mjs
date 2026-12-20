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

/** Round rates only after subtraction. Only changed counts get emphasis. */
function change(base, head, kind = "count") {
  const rate = kind === "rate";
  const format = (value) => (rate ? value.toFixed(2) : String(value));
  if (base === undefined) return { head: format(head), rate };

  let delta = format(head - base);
  if (Number(delta) === 0) delta = "0";
  if (Number(delta) > 0) delta = "+" + delta;

  return {
    base: format(base),
    head: format(head),
    delta,
    rate: Number(rate),
    emphasize: Number(kind === "count" && delta !== "0"),
  };
}

/** Build shared audit metrics for the terminal, Actions summary and PR comment. */
export function comparison({ implementation, tests }, prior, findings) {
  function row(value, kind) {
    return [implementation, tests].map((report) =>
      change(report.baseline && value(report.baseline), value(report), kind),
    );
  }

  // Count additions separately because removals can offset them in the totals.
  const isNew = (item) => item.status === "new";

  const newPairs =
    implementation.pairs.filter(isNew).length +
    tests.pairs.filter(isNew).length;

  const newCandidates = findings.filter(isNew).length;

  return {
    rows: {
      "Duplicated lines": row((r) => r.totals.duplicatedLines),
      "Duplication rate": row((r) => r.totals.percentage, "rate"),
      Pairs: row((r) => r.totals.clones),
      "Largest match (lines)": row((r) => r.largest),
      "Scanned lines": row((r) => r.totals.lines, "size"),
      Files: row((r) => r.totals.sources, "size"),
    },
    unused: change(prior, findings.length),
    newPairs,
    newCandidates,
    review: Number(newPairs + newCandidates > 0),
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
export function presentation(metrics, terminal = false) {
  const title = terminal ? "Code audit · " : "### Code audit · ";

  if (!metrics) {
    const failed = terminal ? color("red", "Failed") : "Failed";

    return title + failed + "\n\nComparison unavailable.";
  }

  const snapshot = metrics.unused.base === undefined;
  const lines = [title + (snapshot ? "Snapshot" : "Passed"), ""];

  if (!snapshot) {
    lines.push(
      (metrics.review ? "Review recommended. " : "") +
        `New pairs: ${metrics.newPairs} · New unused-code candidates: ${metrics.newCandidates}`,
      "",
    );
  }

  function cell({ base, head, delta, rate, emphasize }) {
    if (snapshot) return head + (rate ? "%" : "");
    if (rate) return `${base}% → ${head}% (${delta} pp)`;

    if (emphasize) {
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

  for (const [label, [code, tests]] of Object.entries(metrics.rows)) {
    lines.push(row(label, cell(code), cell(tests)));
  }

  lines.push("", "Unused-code candidates " + cell(metrics.unused));

  if (!snapshot) {
    lines.push(
      "",
      "Rate changes use percentage points (pp) calculated before rounding.",
    );
  }

  return lines.join("\n");
}
