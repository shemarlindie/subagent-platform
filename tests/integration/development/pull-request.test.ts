import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { test } from "vitest";

const template = readFileSync(".github/pull_request_template.md", "utf8");

/** Run the Conventions step with a pull_request event on standard input. */
function check(body: string, draft: boolean) {
  return spawnSync(process.execPath, ["scripts/pull-request.mjs"], {
    input: JSON.stringify({ pull_request: { body, draft } }),
    encoding: "utf8",
  });
}

test("template instructions do not count as answers even in drafts", () => {
  const result = check(template, true);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /What changed and why/);
  assert.match(result.stderr, /How you checked it/);
});

test("drafts need both checklist items and ready pull requests need both checked", () => {
  const body = `## What changed and why
Fix the typo.
## How you checked it
Read the preview.
${template.slice(template.indexOf("## Checklist"))}`;

  assert.equal(check(body, true).status, 0);
  assert.equal(check(body.replace(/- \[ \] .+/, ""), true).status, 1);
  const partial = body.replace("[ ]", "[x]");
  assert.equal(check(partial, false).status, 1);
  assert.equal(check(partial.replace("[ ]", "[X]"), false).status, 0);
});
