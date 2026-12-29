// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { expect, onTestFinished, test } from "vitest";

import { ControllerContext } from "../../../app/state/controller-context.tsx";
import { setup, task } from "../../../app/state/controller-test-harness.ts";
import { ProjectArchive } from "./project-archive.tsx";

test("an archive refresh cannot transfer a deletion review to another task", async () => {
  onTestFinished(cleanup);
  const { controller, transport } = setup();
  await controller.start();
  const archived = { ...task("a"), archived_at: "2026-01-01", title: "First" };
  const other = { ...archived, id: "b", title: "Second" };
  transport.tasks = [archived, other];

  const view = render(
    <ControllerContext value={controller}>
      <ProjectArchive name="Sample" repository="/repo/a" onBack={() => {}} />
    </ControllerContext>,
  );

  fireEvent.click(await view.findByRole("checkbox", { name: /First/ }));
  const old = transport.holdNext("app_preview_task_deletion");
  fireEvent.click(view.getByRole("button", { name: "Delete selected" }));
  await old.started;
  const all = view.getByRole("checkbox", { name: "1 of 2 selected" });
  fireEvent.click(all);
  view.getByRole("button", { name: "Delete task" });

  controller.undo.record({
    label: "Archived First",
    undo: async () => {
      transport.tasks = [other];
    },
    redo: async () => {},
  });

  await act(() => controller.undo.undo());

  await act(async () =>
    old.resolve({
      tasks: [],
      includeSession: false,
      sessionDeletion: { available: false },
      confirmation: "first",
    }),
  );

  expect(view.queryByRole("group", { name: "Confirm deletion" })).toBeNull();
  view.getByRole("checkbox", { name: /Second/ });
});
