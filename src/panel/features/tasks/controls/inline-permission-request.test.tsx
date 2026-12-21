// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, onTestFinished, test, vi } from "vitest";

import { ControllerContext } from "../../../app/state/controller-context.tsx";
import {
  setup,
  task as taskFixture,
} from "../../../app/state/controller-test-harness.ts";
import type { Task } from "../../../app/state/types.ts";
import { InlinePermissionRequest } from "./inline-permission-request.tsx";

test("permission request is actionable inline with a focused optional message", async () => {
  onTestFinished(cleanup);

  const { controller } = setup();
  onTestFinished(() => controller.dispose());

  const decidePermission = vi
    .spyOn(controller.taskActions, "decidePermission")
    .mockResolvedValue(undefined);

  const request = {
    id: "permission-1",
    tool: "Bash",
    kind: "permission",
    input: {
      command: "npm run typecheck",
      description: "Run the checks.",
    },
  } satisfies Task["pending_input"];

  const task: Task = {
    ...taskFixture("task-1"),
    worker_profile: "implementer",
    status: "waiting",
    pending_input: request,
  };

  const view = render(
    <ControllerContext.Provider value={controller}>
      <InlinePermissionRequest task={task} request={request} />
    </ControllerContext.Provider>,
  );

  assert.ok(view.getByRole("heading", { name: "Permission request" }));
  assert.ok(view.getByRole("form", { name: "Permission request: Bash" }));
  assert.ok(view.getByText("Bash"));
  assert.ok(view.getByText("Command"));
  assert.equal(view.getByText("npm run typecheck").tagName, "PRE");
  assert.ok(view.getByRole("button", { name: "Deny" }));
  assert.ok(view.getByRole("button", { name: "Approve this request once" }));

  const trigger = view.getByRole("button", { name: "Add a message" });
  fireEvent.click(trigger);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");

  const message = await view.findByRole("textbox", {
    name: "Optional message to worker",
  });

  assert.equal((message as HTMLInputElement).type, "text");
  await waitFor(() => expect(document.activeElement).toBe(message));

  fireEvent.change(message, { target: { value: "Run only the checks." } });

  fireEvent.click(
    view.getByRole("button", { name: "Approve this request once" }),
  );

  await waitFor(() =>
    expect(decidePermission).toHaveBeenCalledWith(
      task,
      true,
      "Run only the checks.",
    ),
  );
});
