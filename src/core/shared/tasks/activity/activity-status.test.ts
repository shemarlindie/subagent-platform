import assert from "node:assert/strict";

import { test } from "vitest";

import { currentActivityStatus } from "./activity-status.ts";
import { event, sdk } from "./activity-timeline-test-harness.ts";
import { groupActivity } from "./activity-timeline.ts";

test("a withdrawn input request stops masking the running tool", () => {
  const events = [
    event(1, "tool.started", { id: "read", name: "Read" }),
    event(2, "agent.input_required", {
      request: { id: "request", tool: "Read", kind: "permission", input: {} },
    }),
    event(3, "agent.thinking_tokens", { tokens: 10 }),
  ];

  assert.equal(currentActivityStatus(events).text, "Running Read");
});

test("current status follows the most recently updated interleaved operation", () => {
  const starts = [
    event(1, "tool.started", { id: "a", name: "Read" }),
    event(2, "tool.started", { id: "b", name: "Bash" }),
  ];

  assert.equal(currentActivityStatus(starts).text, "Running Bash");

  const current = currentActivityStatus([
    ...starts,
    event(3, "claude.activity", {
      type: "tool_progress",
      tool_use_id: "a",
      tool_name: "Read",
      elapsed_time_seconds: 2,
    }),
  ]);

  assert.equal(current.state, "running");
  assert.match(current.text, /Running Read/);
});

test("a running task can resume before its event tail catches up", () => {
  const events = [
    event(1, "tool.started", { id: "old", name: "Read" }),
    event(2, "agent.completed", { is_error: true }),
    event(3, "task.failed"),
  ];

  const working = { text: "Working", state: "running" };
  assert.deepEqual(currentActivityStatus(events), working);
  events.push(event(4, "task.started", { turn: 2 }));
  assert.deepEqual(currentActivityStatus(events), working);
});

test("submitted input clears a stale current input request", () => {
  const current = currentActivityStatus([
    event(1, "agent.input_required", {
      request: {
        id: "request",
        tool: "AskUserQuestion",
        kind: "question",
        input: {},
      },
    }),
    event(2, "agent.input_submitted"),
  ]);

  assert.equal(current.text, "Working");
  assert.equal(current.state, "running");
});

test("an idle SDK session still needs the host to finish the turn", () => {
  assert.deepEqual(
    currentActivityStatus([sdk(1, "session_state_changed", { state: "idle" })]),
    {
      text: "Finishing up",
      state: "info",
    },
  );
});

test("a failed SDK result overrides the running status and shows the reason in Activity", () => {
  const events = [
    event(1, "agent.completed", {
      subtype: "error_max_turns",
      is_error: true,
      errors: ["Turn limit reached"],
    }),
  ];

  assert.deepEqual(currentActivityStatus(events), {
    text: "Failed",
    state: "failed",
  });

  assert.deepEqual(
    groupActivity(events).map(({ state, summary }) => [state, summary]),
    [["failed", "Turn limit reached"]],
  );
});
