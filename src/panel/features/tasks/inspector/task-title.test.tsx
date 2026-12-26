// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { ControllerContext } from "../../../app/state/controller-context.tsx";
import {
  setup as setupController,
  task as taskFixture,
} from "../../../app/state/controller-test-harness.ts";
import type { Task } from "../../../app/state/types.ts";
import { TaskTitle } from "./task-title.tsx";

afterEach(cleanup);

const task: Task = {
  ...taskFixture("task-1", "/repo"),
  description: "Review the full authentication workflow.",
  status: "completed",
};

function setup() {
  const { controller } = setupController();

  const tool = vi
    .spyOn(controller, "tool")
    .mockResolvedValue({ ...task, title: "Retry title" });

  const refresh = vi.spyOn(controller, "refresh").mockResolvedValue();

  const view = render(
    <ControllerContext.Provider value={controller}>
      <TaskTitle task={task} />
    </ControllerContext.Provider>,
  );

  fireEvent.click(
    view.getByRole("button", { name: "Edit task title: Review" }),
  );

  const input = view.getByRole("textbox", {
    name: "Task title",
  }) as HTMLInputElement;

  return { tool, refresh, view, input };
}

test("inline title trims submissions, keeps a failed edit for retry and refreshes only after success", async () => {
  const { tool, refresh, view, input } = setup();
  tool.mockRejectedValueOnce(new Error("Rename failed"));
  fireEvent.change(input, { target: { value: "  Retry title  " } });
  fireEvent.keyDown(input, { key: "Enter" });

  await waitFor(() =>
    assert.equal(view.getByRole("alert").textContent, "Rename failed"),
  );

  assert.equal(input.value, "  Retry title  ");

  expect(input.getAttribute("aria-invalid")).toBe("true");

  const rename = [
    "app_rename_task",
    { task_id: task.id, title: "Retry title" },
  ];

  assert.deepEqual(tool.mock.calls, [rename]);

  assert.equal(refresh.mock.calls.length, 0);
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(view.queryByRole("textbox")).toBeNull());
  expect(view.queryByRole("alert")).toBeNull();
  assert.deepEqual(tool.mock.calls, [rename, rename]);
  assert.equal(refresh.mock.calls.length, 1);
});
