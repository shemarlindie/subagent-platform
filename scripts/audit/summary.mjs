function location({ file, start, end, changed }) {
  return `${changed ? "*" : ""}${file}:${start}-${end}`;
}

/** Keep old matches out of the first pass through new findings. */
export function summary(base, findings, reports, impact) {
  const lines = [impact, "", base ? "Merge base " + base : "Whole repository"];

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

function metrics({ totals, largest }) {
  return [
    totals.duplicatedLines,
    totals.percentage,
    totals.clones,
    largest,
    totals.lines,
    totals.sources,
  ];
}

function signed(value) {
  if (Number(value) === 0) return "0";

  return Number(value) > 0 ? "+" + value : String(value);
}

/** Compare all matches, including untouched pairs. Round only after subtraction. */
export function comparison(reports, prior, current, violations) {
  const rows = [];

  const table = [
    "### Code audit",
    "",
    "| Scope | Duplicated lines | Rate | Pairs | Largest (lines) | Scanned lines | Files |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  function row(label, values, delta = false) {
    const cells = values.map((value, i) => {
      const number = i === 1 ? value.toFixed(2) : String(value);

      return delta ? signed(number) : number;
    });

    rows.push(cells);
    const display = [...cells];
    display[1] += delta ? " pp" : "%";
    table.push("| " + [label, ...display].join(" | ") + " |");
  }

  for (const [label, report] of [
    ["Implementation", reports.implementation],
    ["Tests", reports.tests],
  ]) {
    const head = metrics(report);

    if (report.baseline) {
      const base = metrics(report.baseline);
      row(label + " base", base);
      row(label + " head", head);

      row(
        "Change",
        head.map((value, i) => value - base[i]),
        true,
      );
    } else {
      row(label, head);
    }
  }

  const candidates = reports.implementation.baseline
    ? `${prior} → ${current} (${signed(current - prior)})`
    : String(current);

  table.push(
    "",
    `Unused-code candidates ${candidates} · Knip violations (current) ${violations}`,
  );

  if (reports.implementation.baseline) {
    table.push(
      "",
      "Rate changes use percentage points (pp) calculated before rounding.",
    );
  }

  return {
    markdown: table.join("\n"),
    metrics: { rows, prior, current, violations },
  };
}
