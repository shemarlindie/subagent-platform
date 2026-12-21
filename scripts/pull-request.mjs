import { readFileSync } from "node:fs";

/** Read level-two sections in document order. */
function sections(markdown) {
  const result = new Map();

  for (const section of markdown.split(/^##[ \t]+/m).slice(1)) {
    const [heading, ...lines] = section.split(/\r?\n/);
    result.set(heading.trim(), lines.join("\n").trim());
  }

  return result;
}

function withoutComments(markdown) {
  return markdown.replace(/<!--[\s\S]*?(?:-->|$)/g, "").trim();
}

const template = sections(
  readFileSync(
    new URL("../.github/pull_request_template.md", import.meta.url),
    "utf8",
  ),
);

/** Match the instruction label so headings can change independently. */
function heading(label) {
  for (const [title, content] of template) {
    if (content.startsWith(`<!-- ${label}:`)) return title;
  }

  throw new Error(`Missing ${label} in the pull request template`);
}

const summary = heading("summary");
const checks = heading("checks");
const notes = heading("notes");

/** Fill the template in order, omitting empty optional sections. */
export function fillPullRequestTemplate(answers) {
  const filled = new Map(template);
  filled.set(summary, answers.summary);
  filled.set(checks, answers.checks);
  filled.set(notes, answers.notes);

  const parts = [];

  for (const [title, content] of filled) {
    const text = withoutComments(content);
    if (text) parts.push(`## ${title}\n\n${text}`);
  }

  return parts.join("\n\n");
}

/** Report all missing sections in one run without printing pull request text. */
function fail(message) {
  console.error(`::error::${message}`);
  process.exitCode = 1;
}

if (import.meta.main) {
  const { pull_request: pr } = JSON.parse(readFileSync(0, "utf8"));
  const body = sections(withoutComments(pr.body ?? ""));

  for (const title of [summary, checks]) {
    if (!body.get(title)) {
      fail(`Fill in "## ${title}" in the pull request description.`);
    }
  }

  const items = new Set(
    (body.get("Checklist") ?? "")
      .split("\n")
      .map((line) => line.trimEnd().replace(/^- \[X\]/, "- [x]")),
  );

  const complete = withoutComments(template.get("Checklist"))
    .split("\n")
    .every(
      (item) =>
        items.has(item.replace("[ ]", "[x]")) || (pr.draft && items.has(item)),
    );

  if (!complete) {
    const action = pr.draft ? "Include" : "Include and check";

    fail(`${action} both template items under "## Checklist".`);
  }
}
