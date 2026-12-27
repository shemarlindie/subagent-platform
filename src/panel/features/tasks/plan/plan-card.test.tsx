// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, test } from "vitest";

import type { ChatPlan } from "../../../../core/shared/tasks/conversation/chat.ts";
import type { PlanStep } from "../../../../core/shared/tasks/plan-contract.ts";
import { steps } from "../../../../core/shared/tasks/plan-test-harness.ts";
import type { TaskPlan } from "../../../../core/shared/tasks/plan.ts";
import { ControllerContext } from "../../../app/state/controller-context.tsx";
import { setup as setupController } from "../../../app/state/controller-test-harness.ts";
import { useChatProgress } from "../chat/use-chat-progress.tsx";
import { PlanCard } from "./plan-card.tsx";
import { PlanHistoryRow } from "./plan-history-row.tsx";

const plan = (s: PlanStep[], stale?: true): TaskPlan => ({
  steps: s,
  ...(stale ? { stale } : {}),
});

afterEach(cleanup);

type CardProps = {
  taskId: string;
  plan: TaskPlan;
  working: boolean;
  onResize?: () => void;
};

function Card({ taskId, plan, ...props }: CardProps) {
  const { plan: disclosure } = useChatProgress(taskId, plan, []);

  return disclosure && <PlanCard disclosure={disclosure} {...props} />;
}

function setup() {
  const { controller } = setupController();

  return (
    plan: TaskPlan,
    working = true,
    taskId = "a",
    onResize?: () => void,
  ) => (
    <ControllerContext.Provider value={controller}>
      <Card plan={plan} working={working} taskId={taskId} onResize={onResize} />
    </ControllerContext.Provider>
  );
}

const visibleSteps = () =>
  screen
    .queryAllByRole("listitem")
    .map((step) => [
      step.querySelector("svg")?.getAttribute("aria-label"),
      step.querySelector(".plan-step-text")?.textContent,
    ]);

test("an open plan shows every step, and collapsing leaves the current one", async () => {
  const card = setup();

  const active = plan(steps("completed", "in_progress", "pending"));
  const view = render(card(active));

  assert.ok(screen.getByRole("region", { name: "Plan, 1 of 3 steps done" }));

  assert.deepEqual(visibleSteps(), [
    ["Done", "Step 1"],
    ["In progress", "Step 2"],
    ["Pending", "Step 3"],
  ]);

  // The current step turns while the worker is on it, and pauses otherwise,
  // as during a compaction.
  assert.ok(view.container.querySelector(".plan-step-spin"));

  view.rerender(card(active, false));

  assert.equal(view.container.querySelector(".plan-step-spin"), null);
  assert.deepEqual(visibleSteps()[1], ["Paused", "Step 2"]);

  await userEvent.click(screen.getByRole("button", { expanded: true }));

  assert.deepEqual(visibleSteps(), []);

  const current = () =>
    screen
      .getByRole("button", { expanded: false })
      .querySelector(".plan-card-current")?.textContent;

  assert.equal(current(), "Step 2");

  // Catching up with `start: 3` can leave an earlier step pending.
  view.rerender(
    card(plan(steps("pending", "completed", "in_progress")), false),
  );

  assert.equal(current(), "Step 3");
});

test("collapsing stays with its task across remounts until the plan changes", async () => {
  const card = setup();
  const open = plan(steps("in_progress", "pending"));
  const view = render(card(open));
  await userEvent.click(screen.getByRole("button", { expanded: true }));

  // Another task's plan is unaffected, and the first stays collapsed on return.
  view.rerender(card(open, true, "b"));
  assert.equal(visibleSteps().length, 2);
  view.unmount();
  const again = render(card(open));
  assert.equal(visibleSteps().length, 0);

  // Merging the same lines into one step produces a new list.
  again.rerender(
    card(plan([{ content: "Step 1\nStep 2", status: "in_progress" }])),
  );

  assert.equal(visibleSteps().length, 1);
});

test("the card reports each resize so Chat can keep its latest message in view", async () => {
  const card = setup();
  let resizes = 0;
  const onResize = () => resizes++;

  const active = plan(steps("in_progress", "pending"));
  const view = render(card(active, true, "a", onResize));

  assert.equal(resizes, 0);

  await userEvent.click(screen.getByRole("button", { expanded: true }));
  assert.equal(resizes, 1);

  // A stale plan only renames the header, so the card keeps its size.
  view.rerender(card({ ...active, stale: true }, true, "a", onResize));

  assert.equal(resizes, 1);

  view.rerender(
    card(plan(steps("in_progress", "pending", "pending")), true, "a", onResize),
  );

  assert.equal(resizes, 2);
});

test("a stale plan says so in both forms and pauses its current step", async () => {
  const card = setup();
  render(card(plan(steps("completed", "in_progress"), true)));

  assert.equal(
    screen.getByRole("button", { expanded: true }).textContent,
    "Plan from before your last message1 of 2",
  );

  assert.deepEqual(visibleSteps()[1], [
    "Waiting for the worker to update the plan",
    "Step 2",
  ]);

  await userEvent.click(screen.getByRole("button", { expanded: true }));

  assert.equal(
    screen.getByRole("button", { expanded: false }).textContent,
    "Plan from before your last message1 of 2",
  );
});

test("an ended plan folds into one Chat row that expands to its steps", async () => {
  const item: ChatPlan = {
    kind: "plan",
    id: "e1",
    event_id: 1,
    steps: steps("completed", "pending"),
  };

  render(<PlanHistoryRow item={item} />);
  const row = screen.getByRole("button", { expanded: false });

  assert.equal(row.querySelector(".plan-card-count")?.textContent, "1 of 2");

  assert.deepEqual(visibleSteps(), []);
  await userEvent.click(row);

  assert.deepEqual(visibleSteps(), [
    ["Done", "Step 1"],
    ["Pending", "Step 2"],
  ]);
});
