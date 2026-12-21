// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onTestFinished, test, vi } from "vitest";

import { steps } from "../../../../core/shared/tasks/plan-test-harness.ts";
import { ControllerContext } from "../../../app/state/controller-context.tsx";
import {
  setup as setupController,
  task,
} from "../../../app/state/controller-test-harness.ts";
import type { Task } from "../../../app/state/types.ts";
import { TaskRow } from "./task-row.tsx";

function renderRow(row: Task) {
  onTestFinished(cleanup);

  const { controller } = setupController();

  onTestFinished(() => controller.dispose());

  const view = render(
    <ControllerContext.Provider value={controller}>
      <TaskRow task={row} current={false} />
    </ControllerContext.Provider>,
  );

  return { controller, view };
}

function openRowMenu(row: Task) {
  const { controller, view } = renderRow(row);
  const element = view.container.querySelector<HTMLElement>("[data-task]");
  assert.ok(element);
  fireEvent.contextMenu(element);

  return { controller, view };
}

test("right-clicking an unread row offers Mark read", async () => {
  const unread = { ...task("a"), unread: true as const };
  const { controller, view } = openRowMenu(unread);
  const toggle = vi.spyOn(controller.taskActions.unread, "toggle");
  const select = vi.spyOn(controller.selection, "select");

  await userEvent.click(
    await view.findByRole("menuitem", { name: "Mark read" }),
  );

  assert.deepEqual(toggle.mock.calls, [[unread]]);
  assert.equal(select.mock.calls.length, 0);
});

test("right-clicking a completed row offers Archive", async () => {
  const completed = { ...task("a"), status: "completed" as const };
  const { controller, view } = openRowMenu(completed);

  const archive = vi
    .spyOn(controller.taskActions.archive, "setArchived")
    .mockResolvedValue({ task_ids: [completed.id], skipped: [] });

  await userEvent.click(await view.findByRole("menuitem", { name: "Archive" }));

  assert.deepEqual(archive.mock.calls, [[[completed], true]]);
});

test("a row names its title, worker, unread state and status", () => {
  const unread = {
    ...task("a"),
    title: "Plan the rollout",
    status: "completed" as const,
    unread: true as const,
  };

  const { view } = renderRow(unread);

  // Without layout, jsdom can join the inline labels without spaces.
  view.getByRole("button", {
    name: /^Plan the rollout\s*reviewer\s*Unread\s*Completed$/,
  });
});

test("a row counts its plan's steps while some are left", () => {
  const count = (row: Task) =>
    renderRow(row)
      .view.container.querySelector(".row-plan")
      ?.textContent?.replace("Plan, ", " · ");

  const plan = (s: ReturnType<typeof steps>) => ({
    ...task("a"),
    plan: { steps: s, turn: 1, updated_at: "" },
  });

  assert.equal(
    count(plan(steps("completed", "pending", "pending"))),
    "1/3 · 1 of 3 steps done",
  );

  assert.equal(count(plan(steps("completed", "completed"))), undefined);
});

test("an idle row shows its latest question, and nothing for a recap alone", () => {
  const reply = { turn: 1, text: "r", recap: "Tests pass." };

  const ask = (patch: Partial<Task>) =>
    renderRow({
      ...task("a"),
      status: "completed",
      turn: 1,
      reply: { ...reply, ask: "Commit it?" },
      ...patch,
    }).view.container.querySelector(".row-attention")?.textContent;

  assert.equal(ask({}), "Commit it?");
  assert.equal(ask({ reply }), undefined);
  assert.equal(ask({ status: "running", turn: 2 }), undefined);
});
