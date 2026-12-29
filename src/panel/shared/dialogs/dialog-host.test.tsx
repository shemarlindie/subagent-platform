// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { expect, test } from "vitest";

import { ControllerContext } from "../../app/state/controller-context.tsx";
import { setup, task } from "../../app/state/controller-test-harness.ts";
import { DialogHost } from "./dialog-host.tsx";

test("cancelling a restored dialog returns to the draft underneath", async (t) => {
  t.onTestFinished(cleanup);

  const { controller, transport } = setup(false, {
    initial: {
      view: { selected: "one" },
      dialogs: [
        { kind: "handoff", taskId: "one", draft: { message: "Unsent" } },
        { kind: "project" },
      ],
    },
    save() {},
  });

  transport.tasks = [task("one")];
  await controller.start();

  const view = render(
    <ControllerContext.Provider value={controller}>
      <DialogHost />
    </ControllerContext.Provider>,
  );

  fireEvent.click(view.getByRole("button", { name: "Cancel" }));
  const message = view.getByRole("textbox", { name: "Message" });
  expect(message).toHaveProperty("value", "Unsent");
  expect(document.activeElement).toBe(message);
});
