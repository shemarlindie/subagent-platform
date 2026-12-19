import assert from "node:assert/strict";

import { test } from "vitest";

import { previewTasks } from "../../../../../dev/panel/scenarios/fixtures.ts";
import type { Task } from "../../../app/state/types.ts";
import { attentionLine, permissionAction } from "./attention-line.ts";

const fixture = (id: string) =>
  previewTasks.find((task) => task.id === id) as Task;

const line = (id: string) => attentionLine(fixture(id));

test("names what each task that needs attention waits on", () => {
  assert.deepEqual(
    [
      "preview-stacked-questions",
      "preview-folder-trust",
      "preview-oversized-permission",
      "preview-claude-mcp-tool",
      "preview-mcp-tool",
    ].map(line),
    [
      "Which sign-in methods should ship in the first release? +2 more",
      "Run git diff --stat HEAD~3 -- src/session?",
      "Write sessions.json?",
      "Run save_note?",
      "Run save_note?",
    ],
  );
});

// The list reads these from the task's latest reply and live status.
test("names a wrap-up question and a rate limit pause", () => {
  const task = fixture("preview-edit-log");
  const ask = "Which store should back the cache?";

  assert.equal(
    attentionLine({
      ...task,
      status: "completed",
      reply: { turn: task.turn, text: "", ask, blocked: true },
    }),
    ask,
  );

  assert.equal(
    attentionLine({
      ...task,
      status: "running",
      live_activity: { text: "Waiting for rate limit reset", state: "running" },
    }),
    "Waiting for rate limit reset",
  );
});

test("asks about other permission requests by what they would do", () => {
  const task = fixture("preview-edit-permission");

  const ask = (tool: string, input: Record<string, unknown>) =>
    attentionLine({
      ...task,
      pending_input: { id: "request", kind: "permission", tool, input },
    });

  assert.equal(
    ask("NotebookEdit", { notebook_path: "/repo/analysis.ipynb" }),
    "Edit analysis.ipynb?",
  );

  assert.equal(
    ask("WebFetch", { url: "https://example.com/docs", prompt: "Summarize" }),
    "Fetch https://example.com/docs?",
  );

  assert.equal(
    ask("Agent", { description: "Search the auth code." }),
    "Search the auth code?",
  );

  assert.equal(ask("ExitPlanMode", {}), "Use ExitPlanMode?");
});

test("only the pending question shortens a multiline command to its first line", () => {
  const command = "npm test\nnpm run build";

  const request = {
    id: "r",
    kind: "permission",
    tool: "Bash",
    input: { command },
  } as const;

  assert.equal(
    attentionLine({ ...fixture("preview-input"), pending_input: request }),
    "Run npm test…?",
  );

  assert.deepEqual(permissionAction(request, "Approved"), {
    text: "Approved",
    target: command,
  });
});

test("decisions name targets without repeating file contents or tool arguments", () => {
  const confirm = (tool: string, input: Record<string, unknown>) =>
    permissionAction({ id: "r", kind: "permission", tool, input }, "Approved");

  assert.deepEqual(
    confirm("Edit", { file_path: "/repo/app.ts", new_string: "code" }),
    { text: "Approved file edit", target: "/repo/app.ts" },
  );

  assert.deepEqual(
    confirm("mcp__notes__save", { command: "private argument" }),
    { text: "Approved tool call", target: "save" },
  );

  assert.deepEqual(
    confirm("Codex command", { network: { host: "example.com" } }),
    { text: "Approved network access", target: "example.com" },
  );

  assert.deepEqual(
    confirm("WebFetch", {
      url: "https://user:secret@example.com/docs?query=full#section",
    }),
    { text: "Approved web request", target: "https://example.com/docs" },
  );

  assert.deepEqual(confirm("ExitPlanMode", {}), {
    text: "Approved",
    target: "ExitPlanMode",
  });

  const request = fixture("preview-oversized-permission").pending_input;
  assert.ok(request);

  assert.deepEqual(permissionAction(request, "Denied"), {
    text: "Denied file write",
    target: "/demo/fixtures/sessions.json",
  });
});

test("leaves other tasks without a line", () => {
  assert.equal(line("preview-edit-log"), undefined);
});
