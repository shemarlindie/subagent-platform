import { readFileSync } from "node:fs";

/** Read level-two sections without counting template instructions as content. */
function sections(markdown) {
  const text = markdown.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  const result = new Map();

  for (const section of text.split(/^##[ \t]+/m).slice(1)) {
    const [heading, ...lines] = section.split(/\r?\n/);
    result.set(heading.trim(), lines.join("\n").trim());
  }

  return result;
}

const template = readFileSync(
  new URL("../.github/pull_request_template.md", import.meta.url),
  "utf8",
);

export const checklist = sections(template).get("Checklist");

/** Report all missing sections in one run without printing pull request text. */
function fail(message) {
  console.error(`::error::${message}`);
  process.exitCode = 1;
}

if (import.meta.main) {
  const { pull_request: pr } = JSON.parse(readFileSync(0, "utf8"));
  const body = sections(pr.body ?? "");

  for (const heading of ["What changed and why", "How you checked it"]) {
    if (!body.get(heading)) {
      fail(`Fill in "## ${heading}" in the pull request description.`);
    }
  }

  const items = new Set(
    (body.get("Checklist") ?? "")
      .split("\n")
      .map((line) => line.trimEnd().replace(/^- \[X\]/, "- [x]")),
  );

  const complete = checklist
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
