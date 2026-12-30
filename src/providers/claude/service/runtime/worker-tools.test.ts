import assert from "node:assert/strict";

import { test } from "vitest";

import { context, toolDecision, turnOptions } from "./claude-test-harness.ts";

test("an open plan returns to the worker after compaction, and subagents can't change it", async () => {
  const { c } = await context();
  const options = await turnOptions(c);
  const sessionStart = options.hooks?.SessionStart?.[0]?.hooks[0];
  assert.ok(sessionStart);
  const signal = new AbortController().signal;
  const base = { session_id: "x", transcript_path: "x", cwd: "x" };

  const reminder = async (source: "startup" | "resume" | "compact") => {
    const output = (await sessionStart(
      { ...base, hook_event_name: "SessionStart", source },
      undefined,
      { signal },
    )) as { hookSpecificOutput?: { additionalContext?: string } };

    return output.hookSpecificOutput?.additionalContext;
  };

  const plan = (status: "in_progress" | "completed") => ({
    steps: [
      { content: "Read", status: "completed" as const },
      { content: "Report", status },
    ],
  });

  c.task.plan = plan("in_progress");

  const expected = [
    "Your plan for this task, as the user's panel shows it:",
    "1. [completed] Read",
    "2. [in_progress] Report",
    "Keep it current with `mcp__subx__update_plan`: advance as steps finish, use done and start if you're past the step in progress, or send a new list if the work changed.",
  ].join("\n");

  assert.equal(await reminder("compact"), expected);
  assert.equal(await reminder("startup"), undefined);
  assert.equal(await reminder("resume"), undefined);
  c.task.plan = plan("completed");
  assert.equal(await reminder("compact"), undefined);

  const decision = (agent?: string) =>
    toolDecision(options, "mcp__subx__update_plan", { advance: true }, agent);

  assert.equal(await decision("subagent-1"), "deny");
  assert.equal(await decision(), undefined);
});
