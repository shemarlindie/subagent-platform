import assert from "node:assert/strict";

import { test } from "vitest";

import { task as taskFixture } from "../../../app/state/controller-test-harness.ts";
import { draftRow, spentBudget } from "./chat-model.ts";

const running = taskFixture("task-1");

const failed = {
  ...running,
  status: "failed",
  error_code: "cost_budget_exhausted",
  budget: { max_cost_usd: 2 },
  turn: 2,
  cost_usd: 1,
} as const;

test("a provider can stop below its limit, but only an idle task needs a raise", () => {
  assert.deepEqual(spentBudget({ ...failed, cost_usd: 1.97 }), {
    used: 1.97,
    allowed: 2,
  });

  assert.equal(spentBudget({ ...failed, status: "completed" }), undefined);

  assert.equal(
    spentBudget({ ...failed, status: "running", cost_usd: 9 }),
    undefined,
  );

  assert.equal(
    spentBudget({
      ...failed,
      error_code: undefined,
      error: "Could not read the cost budget configuration.",
    }),
    undefined,
  );
});

test("a raise clears only the matching turn's failure, and only below the new limit", () => {
  const raised = { ...failed, budget_raised_for_turn: 2 };
  assert.equal(spentBudget(raised), undefined);

  assert.deepEqual(spentBudget({ ...raised, cost_usd: 2.5 }), {
    used: 2.5,
    allowed: 2,
  });

  assert.deepEqual(spentBudget({ ...failed, budget_raised_for_turn: 1 }), {
    used: 1,
    allowed: 2,
  });
});

test("a listed draft row shows finished paragraphs only, and none before the first", () => {
  const listed = (text: string) => ({
    ...running,
    draft: { message_id: "m", text },
  });

  assert.equal(draftRow(listed("Still writing"), undefined), undefined);

  assert.equal(
    draftRow(listed("Done.\n\nStill wri"), undefined)?.message.text,
    "Done.",
  );
});

test("a followed draft row shows the paragraphs the follower kept", () => {
  const draft = { task: running.id, message_id: "m", text: "Done." };

  assert.equal(draftRow(running, draft)?.message.text, "Done.");
});
