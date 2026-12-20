function location({ file, start, end, changed }) {
  return `${changed ? "*" : ""}${file}:${start}-${end}`;
}

/** Keep old matches out of the first pass through new findings. */
export function summary(base, findings, reports) {
  const lines = [base ? "Merge base " + base : "Whole repository"];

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

  lines.push("", "Whole checkout");

  for (const [group, { totals, largest }] of Object.entries(reports)) {
    lines.push(
      `${group} ${totals.sources} files, ${totals.duplicatedLines} duplicated lines (${totals.percentage.toFixed(2)}%), largest match ${largest} lines`,
    );
  }

  return lines;
}
