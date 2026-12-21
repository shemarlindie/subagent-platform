import assert from "node:assert/strict";

import { test } from "vitest";

import { task } from "../../../app/state/controller-test-harness.ts";
import type { Task } from "../../../app/state/types.ts";
import { runtimeLive, taskRuntimeMs } from "./duration.ts";

const started = Date.parse("2026-10-02T08:00:00Z");

const running: Task = {
  ...task("t"),
  runtime_ms: 60_000,
  run_started_at: new Date(started).toISOString(),
};

test("a running task adds its current run to finished runtime", () => {
  assert.equal(runtimeLive(running), true);
  assert.equal(taskRuntimeMs(running, started + 30_000), 90_000);
  // A clock behind the server never yields negative time.
  assert.equal(taskRuntimeMs(running, started - 5_000), 60_000);
});

test("a run held for input freezes at the request time and resumes against the same start", () => {
  const waiting: Task = {
    ...running,
    status: "waiting",
    updated_at: new Date(started + 30_000).toISOString(),
    pending_input: {
      id: "question",
      kind: "question",
      tool: "AskUserQuestion",
      input: {},
    },
  };

  assert.equal(runtimeLive(waiting), false);
  assert.equal(taskRuntimeMs(waiting, started + 30_000), 90_000);
  assert.equal(taskRuntimeMs(waiting, started + 90_000), 90_000);

  const resumed = {
    ...waiting,
    status: "running" as const,
    pending_input: undefined,
  };

  assert.equal(runtimeLive(resumed), true);
  assert.equal(taskRuntimeMs(resumed, started + 90_000), 150_000);

  assert.equal(
    taskRuntimeMs({ ...waiting, updated_at: "" }, started + 90_000),
    60_000,
  );
});
