import assert from "node:assert/strict";

import { test } from "vitest";

import { task } from "../../../app/state/controller-test-harness.ts";
import { attentionLine, permissionAction } from "./attention-line.ts";

const row = task("one");
const url = "https://user:secret@example.com/docs?query=full#section";

const permission = (tool: string, input: Record<string, unknown>) =>
  ({ id: "r", kind: "permission", tool, input }) as const;

test("shows the first question and counts the rest", () => {
  const questions = [
    { question: "Which format?" },
    { question: "Which version?" },
  ];

  const pending_input = {
    id: "q",
    tool: "AskUserQuestion",
    kind: "question",
    input: { questions },
  } as const;

  assert.equal(
    attentionLine({ ...row, pending_input }),
    "Which format? +1 more",
  );
});

test("shows the current question or pause, leaving out recaps and older questions", () => {
  const idle = { ...row, status: "completed" as const };
  const reply = { turn: row.turn, text: "", recap: "Tests pass." };
  const ask = "Which store should back the cache?";
  assert.equal(attentionLine(row), undefined);
  assert.equal(attentionLine({ ...idle, reply }), undefined);
  assert.equal(attentionLine({ ...idle, reply: { ...reply, ask } }), ask);

  assert.equal(
    attentionLine({ ...idle, reply: { ...reply, ask, blocked: true } }),
    ask,
  );

  assert.equal(
    attentionLine({ ...row, turn: row.turn + 1, reply: { ...reply, ask } }),
    undefined,
  );

  assert.equal(
    attentionLine({
      ...row,
      live_activity: { text: "Waiting for rate limit reset", state: "running" },
    }),
    "Waiting for rate limit reset",
  );
});

test("asks about other permission requests by what they would do", () => {
  const ask = (tool: string, input: Record<string, unknown>) =>
    attentionLine({ ...row, pending_input: permission(tool, input) });

  assert.equal(ask("Codex MCP tool", { tool: "save_note" }), "Run save_note?");
  assert.equal(ask("mcp__notes__save_note", {}), "Run save_note?");
  assert.equal(ask("Write", { file_path: "/repo/app.ts" }), "Write app.ts?");

  assert.equal(
    ask("NotebookEdit", { notebook_path: "/repo/analysis.ipynb" }),
    "Edit analysis.ipynb?",
  );

  assert.equal(ask("WebFetch", { url }), "Fetch https://example.com/docs?");

  assert.equal(
    ask("Agent", { description: "Search the auth code." }),
    "Search the auth code?",
  );

  assert.equal(ask("ExitPlanMode", {}), "Use ExitPlanMode?");
});

test("only the pending question shortens a multiline command to its first line", () => {
  const command = "npm test\nnpm run build";

  const request = permission("Bash", {
    command,
    description: "Test and build",
  });

  assert.equal(
    attentionLine({ ...row, pending_input: request }),
    "Run npm test…?",
  );

  assert.deepEqual(permissionAction(request, "Approved"), {
    text: "Approved",
    target: command,
  });
});

test("decisions name targets without repeating file contents or tool arguments", () => {
  const confirm = (tool: string, input: Record<string, unknown>) =>
    permissionAction(permission(tool, input), "Approved");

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

  assert.deepEqual(confirm("WebFetch", { url }), {
    text: "Approved web request",
    target: "https://example.com/docs",
  });

  assert.deepEqual(confirm("ExitPlanMode", {}), {
    text: "Approved",
    target: "ExitPlanMode",
  });

  const request = permission("Write", {
    file_path: "/demo/fixtures/sessions.json",
    content: "private",
  });

  assert.deepEqual(permissionAction(request, "Denied"), {
    text: "Denied file write",
    target: "/demo/fixtures/sessions.json",
  });
});
