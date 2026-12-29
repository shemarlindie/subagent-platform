// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, onTestFinished, test } from "vitest";

import { ControllerContext } from "../../../app/state/controller-context.tsx";
import { setup, task } from "../../../app/state/controller-test-harness.ts";
import { stubProperty } from "../../../shared/utils/dom-test-harness.ts";
import { ProjectArchive } from "./project-archive.tsx";

const preview = {
  tasks: [],
  includeSession: false,
  sessionDeletion: { available: true },
  confirmation: "reviewed",
};

async function openArchive() {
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

  const open = await view.findByRole("button", { name: "Delete all" });

  return { view, controller, transport, other, open };
}

test("an archive refresh cannot transfer a deletion review to another task", async () => {
  const { view, controller, transport, other } = await openArchive();

  fireEvent.click(view.getByRole("checkbox", { name: /First/ }));
  const old = transport.holdNext("app_preview_task_deletion");
  fireEvent.click(view.getByRole("button", { name: "Delete selected" }));
  await old.started;
  fireEvent.click(view.getByRole("checkbox", { name: "1 of 2 selected" }));
  view.getByRole("checkbox", { name: "1 of 2 selected" });

  controller.undo.record({
    label: "Archived First",
    undo: async () => {
      transport.tasks = [other];
    },
    redo: async () => {},
  });

  await act(() => controller.undo.undo());

  await act(async () => old.resolve(preview));
  expect(view.queryByRole("group", { name: "Confirm deletion" })).toBeNull();
  view.getByRole("checkbox", { name: /Second/ });
});

test("reopening during the exit animation drops consent to delete sessions", async () => {
  const { view, transport, open } = await openArchive();
  const requests: boolean[] = [];

  transport.handler = (name, args) => {
    if (name !== "app_preview_task_deletion") return;
    const includeSession = Boolean(args.delete_agent_task);
    requests.push(includeSession);

    return { ...preview, includeSession };
  };

  const option = () => view.getByRole("switch", { name: /Also delete/ });
  await userEvent.click(open);
  await userEvent.click(option());

  // Hold the leaving panel in place until after the user opens it again.
  stubProperty(window, "matchMedia", () => ({ matches: false }));
  stubProperty(HTMLElement.prototype, "animate", () => ({ cancel() {} }));
  fireEvent.click(view.getByRole("button", { name: "Cancel" }));
  await userEvent.click(open);
  expect(option().getAttribute("aria-checked")).toBe("false");
  expect(requests).toEqual([false, true, false]);
});
