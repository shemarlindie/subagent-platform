// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render } from "@testing-library/react";
import { expect, test } from "vitest";

import { ControllerContext } from "../../app/state/controller-context.tsx";
import { setup, task } from "../../app/state/controller-test-harness.ts";
import { usePersistedDialogForm } from "./use-persisted-dialog-form.ts";

function DraftForm() {
  const { register } = usePersistedDialogForm("handoff", {
    message: "initial value",
  });

  return <input aria-label="Message" {...register("message")} />;
}

test("a dialog records edits and restores its saved draft", (t) => {
  t.onTestFinished(cleanup);
  const dialog = { kind: "handoff", task: task("task-1") } as const;
  const { controller } = setup();
  controller.open(dialog);

  const view = render(
    <ControllerContext.Provider value={controller}>
      <DraftForm />
    </ControllerContext.Provider>,
  );

  fireEvent.change(view.getByRole("textbox"), {
    target: { value: "edited request" },
  });

  const draft = controller.dialogs.draft("handoff");
  assert.deepEqual(draft, { message: "edited request" });
  view.unmount();

  const { controller: restored } = setup(false, {
    initial: {
      view: {},
      dialogs: [{ kind: "handoff", taskId: dialog.task.id, draft }],
    },
    save() {},
  });

  restored.open(dialog);

  const reopened = render(
    <ControllerContext.Provider value={restored}>
      <DraftForm />
    </ControllerContext.Provider>,
  );

  expect(reopened.getByRole("textbox")).toHaveProperty(
    "value",
    "edited request",
  );
});
