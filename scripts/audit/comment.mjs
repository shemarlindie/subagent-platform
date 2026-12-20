// Only known labels and numeric fields from the untrusted scan may reach Markdown.
function metrics(input) {
  const labels = [
    "Duplicated lines",
    "Duplication rate",
    "Pairs",
    "Largest match (lines)",
    "Scanned lines",
    "Files",
  ];

  const flag = (n) => n === 0 || n === 1;
  const count = (n) => Number.isSafeInteger(n) && n >= 0;

  const numeric = (n) =>
    typeof n === "string" && /^[+-]?\d{1,12}(\.\d{2})?$/.test(n);

  const cell = (c) =>
    c &&
    [c.base, c.head, c.delta].every(numeric) &&
    flag(c.rate) &&
    flag(c.emphasize);

  const pair = (a) => Array.isArray(a) && a.length === 2 && a.every(cell);

  try {
    const m = JSON.parse(input || "null");

    if (
      m?.rows &&
      Object.keys(m.rows).length === labels.length &&
      labels.every((label) => pair(m.rows[label])) &&
      cell(m.unused) &&
      count(m.newPairs) &&
      count(m.newCandidates) &&
      flag(m.review)
    ) {
      return m;
    }
  } catch {
    return;
  }
}

/** Publish the audit result from the trusted base, skipping superseded PR heads. */
export default async function comment(github, context) {
  const data = metrics(process.env.METRICS);
  const marker = "<!-- code-audit -->";
  const failed = process.env.RESULT !== "success";

  const lines = [
    marker,
    "### Code audit · " + (failed ? "Failed" : "Passed"),
    "",
  ];

  const findings = data
    ? `New pairs: ${data.newPairs} · New unused-code candidates: ${data.newCandidates}`
    : "Comparison unavailable.";

  if (failed) {
    lines.push("> [!CAUTION]", "> Audit failed. " + findings);
  } else if (data?.review) {
    lines.push("> [!WARNING]", "> Review recommended. " + findings);
  } else {
    lines.push(findings);
  }

  if (data) {
    const [code, tests] = data.rows["Duplicated lines"];
    const change = (c) => (c.emphasize ? "**" + c.delta + "**" : c.delta);

    const row = (label, c) =>
      `| ${label} | ${c.base} | ${c.head} | ${change(c)} |`;

    const detail = (c) =>
      c.rate
        ? `${c.base}% → ${c.head}% (${c.delta} pp)`
        : `${c.base} → ${c.head} (${change(c)})`;

    lines.push(
      "",
      "| Metric | Base | PR | Change |",
      "| --- | ---: | ---: | ---: |",
      row("Duplicate lines in code", code),
      row("Duplicate lines in tests", tests),
      row("Unused-code candidates", data.unused),
      "",
      "<details>",
      "<summary>Duplication details</summary>",
      "",
      "| Metric | Implementation | Tests |",
      "| --- | ---: | ---: |",
      ...Object.entries(data.rows).map(
        ([label, cells]) => `| ${label} | ${cells.map(detail).join(" | ")} |`,
      ),
      "",
      "Rate changes use percentage points (pp) calculated before rounding.",
      "",
      "</details>",
    );
  }

  const repo = context.repo;

  lines.push(
    "",
    `[View audit run](${process.env.GITHUB_SERVER_URL}/${repo.owner}/${repo.repo}/actions/runs/${context.runId})`,
  );

  const body = lines.join("\n");

  // Skip the update if another push arrived during the scan.
  const { number, head } = context.payload.pull_request;
  const pr = await github.rest.pulls.get({ ...repo, pull_number: number });
  if (pr.data.head.sha !== head.sha) return;
  const issues = github.rest.issues;
  const target = { ...repo, issue_number: number };

  const comments = await github.paginate(issues.listComments, {
    ...target,
    per_page: 100,
  });

  const existing = comments.find(
    (c) =>
      c.user?.login === "github-actions[bot]" && c.body?.startsWith(marker),
  );

  if (existing) {
    await issues.updateComment({ ...repo, comment_id: existing.id, body });
  } else {
    await issues.createComment({ ...target, body });
  }
}
