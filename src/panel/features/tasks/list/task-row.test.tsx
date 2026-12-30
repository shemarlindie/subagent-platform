// @vitest-environment jsdom
import assert from "node:assert/strict";

import { test } from "vitest";

import { steps } from "../../../../core/shared/tasks/plan-test-harness.ts";
import { task } from "../../../app/state/controller-test-harness.ts";
import { renderTaskList } from "./task-list-test-harness.ts";

test("a row shows progress and names the completed steps until the plan finishes", () => {
  const plan = (s: ReturnType<typeof steps>) => ({
    ...task("a"),
    plan: { steps: s, turn: 1, updated_at: "" },
  });

  const { view, update } = renderTaskList({
    tasks: [plan(steps("completed", "pending", "pending"))],
    filter: "all",
  });

  view.getByText("1/3");
  view.getByRole("button", { name: /Plan, 1 of 3 steps done/ });
  update({ tasks: [plan(steps("completed", "completed"))] });
  assert.equal(view.container.querySelector(".row-plan"), null);
});
