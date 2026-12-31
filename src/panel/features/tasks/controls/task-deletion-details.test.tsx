import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import type { TaskDeletionPreview } from "../../../../core/shared/tasks/deletion-contract.ts";
import { ControllerContext } from "../../../app/state/controller-context.tsx";
import { setup as setupController } from "../../../app/state/controller-test-harness.ts";
import { TaskDeletionDetails } from "./task-deletion-details.tsx";

afterEach(cleanup);

function removalDetails(tasks: TaskDeletionPreview["tasks"]) {
  const preview = {
    tasks,
    includeSession: true,
    sessionDeletion: { available: true },
  };

  const { controller } = setupController();

  return render(
    <ControllerContext.Provider value={controller}>
      <TaskDeletionDetails
        review={{
          preview,
          includeSession: true,
          checking: false,
          confirmation: undefined,
          error: undefined,
          reload: () => {},
        }}
        disabled={false}
        onIncludeSession={() => {}}
      />
    </ControllerContext.Provider>,
  );
}

test("retry lists only remaining local resources", () => {
  const view = removalDetails([
    {
      id: "task",
      title: "Example",
      repository: "/repo",
      branch: "task/example",
      session: { provider: "claude", id: "transcript", resources: [] },
    },
  ]);

  const counts = within(view.getByRole("list", { name: "Will be removed" }));

  expect(
    counts.getAllByRole("listitem").map((item) => item.textContent),
  ).toEqual(["1 task", "1 branch"]);

  view.getByText("Provider session already removed");

  const resources = within(
    view.getByRole("list", { name: "Resources to remove for Example" }),
  );

  expect(resources.getAllByRole("listitem")).toHaveLength(1);
  resources.getByText("task/example");
});

test("mixed retry keeps whole-tree consent for the remaining live tree", () => {
  const tasks = ["gone", "live"].map((id) => ({
    id,
    title: id,
    repository: "/repo",
    session: {
      id,
      provider: "codex",
      resources: [],
      tree: {
        root: id,
        children: id === "gone" ? ["child"] : [],
        ...(id === "gone" ? { absent: true as const } : {}),
      },
    },
  }));

  const view = removalDetails(tasks);

  const counts = within(view.getByRole("list", { name: "Will be removed" }));
  counts.getByText("1 session tree");

  view.getByText(/including any added before deletion finishes/);

  fireEvent.click(
    view.getByRole("button", { name: /Provider session already removed/ }),
  );

  const removed = within(
    view.getByRole("list", { name: "Already removed sessions for gone" }),
  );

  removed.getByText("gone");
  removed.getByText("child");
});

test("pending work of tasks the panel hasn't listed comes from the preview", () => {
  const target = { title: "Example", repository: "/repo" };

  const view = removalDetails([
    { ...target, id: "a", pending: { turn: true, queued: [] } },
    { ...target, id: "b", pending: { turn: false, queued: ["One", "Two"] } },
    { ...target, id: "c" },
  ]);

  expect(
    within(view.getByRole("list", { name: "Pending work" }))
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["Stop 1 turn", "Discard 2 queued messages"]);
});
