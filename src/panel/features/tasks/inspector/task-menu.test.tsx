// @vitest-environment jsdom
import assert from "node:assert/strict";

import { Tooltip } from "@base-ui/react/tooltip";
import { cleanup, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onTestFinished, test, vi } from "vitest";

import { ControllerContext } from "../../../app/state/controller-context.tsx";
import {
  setup as setupController,
  task as taskFixture,
} from "../../../app/state/controller-test-harness.ts";
import type { Task } from "../../../app/state/types.ts";
import { TaskMenu } from "./task-menu.tsx";

const task: Task = {
  ...taskFixture("task-1", "/repo"),
  status: "completed",
};

// A running task can still open its deletion preview.
test("task menu disables deletion while another action runs", async () => {
  onTestFinished(cleanup);

  const { controller } = setupController();

  onTestFinished(() => controller.dispose());
  const snapshot = { ...controller.getSnapshot(), busy: true };
  vi.spyOn(controller, "getSnapshot").mockReturnValue(snapshot);

  const open = vi.spyOn(controller, "open");

  const view = render(
    <ControllerContext.Provider value={controller}>
      <Tooltip.Provider>
        <TaskMenu task={task} />
      </Tooltip.Provider>
    </ControllerContext.Provider>,
  );

  const user = userEvent.setup();
  await user.click(view.getByRole("button", { name: "Task actions" }));
  const action = await view.findByRole("menuitem", { name: "Delete task" });
  assert.equal(action.getAttribute("aria-disabled"), "true");
  await user.click(action);
  assert.equal(open.mock.calls.length, 0);
});
