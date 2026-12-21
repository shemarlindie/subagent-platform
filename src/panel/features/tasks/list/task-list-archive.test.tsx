// @vitest-environment jsdom
import assert from "node:assert/strict";

import type { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { test, vi } from "vitest";

import { task } from "../../../app/state/controller-test-harness.ts";
import type { Snapshot, Task } from "../../../app/state/types.ts";
import { renderTaskList } from "./task-list-test-harness.ts";

const done = (id: string, patch: Partial<Task> = {}): Task => ({
  ...task(id),
  status: "completed",
  ...patch,
});

function setup(patch: Partial<Snapshot>) {
  const { controller, view } = renderTaskList(patch);

  const tool = vi
    .spyOn(controller, "tool")
    .mockResolvedValue({ task_ids: [], skipped: [] });

  const open = vi.spyOn(controller, "open");

  return { tool, open, view };
}

const openMenu = async (view: ReturnType<typeof render>, name: string) => {
  await userEvent.click(
    view.getByRole("button", { name: `Actions for ${name}` }),
  );
};

const projectTasks = [
  done("a", { title: "Parser" }),
  done("b", { title: "Lexer" }),
  task("busy"),
  done("failed", { status: "failed" }),
  done("old", { archived_at: "then" }),
  done("elsewhere", { repository: "/repo/b" }),
];

test("a project's header menu archives its completed tasks in scope, whatever the search shows", async () => {
  const { tool, view } = setup({
    tasks: projectTasks,
    filter: "all",
    search: "parser",
  });

  await openMenu(view, "a");

  await userEvent.click(
    await view.findByRole("menuitem", { name: "Archive completed" }),
  );

  assert.deepEqual(tool.mock.calls, [
    ["app_set_tasks_archived", { task_ids: ["a", "b"], archived: true }],
  ]);
});

test("a project's header menu asks before archiving all its tasks when one has pending work", async () => {
  const { tool, open, view } = setup({
    tasks: projectTasks,
    filter: "all",
    search: "parser",
  });

  await openMenu(view, "a");

  await userEvent.click(
    await view.findByRole("menuitem", { name: "Archive all" }),
  );

  assert.deepEqual(tool.mock.calls, []);
  const dialog = open.mock.calls[0]?.[0];
  assert.equal(dialog?.kind, "archive");

  assert.deepEqual(
    dialog.tasks.map(({ id }) => id),
    ["a", "b", "busy", "failed"],
  );
});

test("a project's header menu reads the read completed tasks the list left out before archiving", async () => {
  const { tool, view } = setup({
    tasks: [task("busy"), done("listed")],
    readCompleted: { "/repo/a": 1 },
    filter: "active",
  });

  tool.mockImplementation((name) =>
    Promise.resolve(
      name === "app_list_tasks"
        ? {
            tasks: [
              task("busy"),
              done("listed"),
              done("read", { repository: "/worktrees/a", project: "/repo/a" }),
            ],
          }
        : { task_ids: [], skipped: [] },
    ),
  );

  await openMenu(view, "a");

  await userEvent.click(
    await view.findByRole("menuitem", { name: "Archive completed" }),
  );

  assert.deepEqual(tool.mock.calls, [
    [
      "app_list_tasks",
      {
        conversation_id: null,
        project: "/repo/a",
        read_completed: "all",
      },
    ],
    [
      "app_set_tasks_archived",
      { task_ids: ["listed", "read"], archived: true },
    ],
  ]);
});
