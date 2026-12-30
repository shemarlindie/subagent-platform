// @vitest-environment jsdom
import assert from "node:assert/strict";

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

function setup(patch: Partial<Snapshot> = {}) {
  const { controller, view, update } = renderTaskList({
    tasks: projectTasks,
    filter: "all",
    search: "parser",
    ...patch,
  });

  const tool = vi
    .spyOn(controller, "tool")
    .mockResolvedValue({ task_ids: [], skipped: [] });

  const open = vi.spyOn(controller, "open");

  const choose = async (name: string) => {
    await userEvent.click(view.getByRole("button", { name: "Actions for a" }));
    await userEvent.click(await view.findByRole("menuitem", { name }));
  };

  return { tool, open, choose, update };
}

const projectTasks = [
  done("a", { title: "Parser" }),
  done("b", { title: "Lexer" }),
  task("busy"),
  done("failed", { status: "failed" }),
  done("old", { archived_at: "then" }),
  done("elsewhere", { repository: "/repo/b" }),
];

test("a project's header menu archives its completed tasks in scope, whatever the search shows", async () => {
  const { tool, choose } = setup();
  await choose("Archive completed");

  assert.deepEqual(tool.mock.calls, [
    ["app_set_tasks_archived", { task_ids: ["a", "b"], archived: true }],
  ]);
});

test("a project's header menu asks before archiving all its tasks when one has pending work", async () => {
  const { tool, open, choose } = setup();
  await choose("Archive all");

  assert.deepEqual(tool.mock.calls, []);
  const dialog = open.mock.calls[0]?.[0];
  assert.equal(dialog?.kind, "archive");

  assert.deepEqual(
    dialog.tasks.map(({ id }) => id),
    ["a", "b", "busy", "failed"],
  );
});

test("a project's header menu reads the read completed tasks the list left out before archiving", async () => {
  const { tool, choose } = setup({
    tasks: [task("busy"), done("listed")],
    readCompleted: { "/repo/a": 1 },
    filter: "active",
    search: "",
  });

  tool.mockResolvedValueOnce({
    tasks: [
      task("busy"),
      done("listed"),
      done("read", { repository: "/worktrees/a", project: "/repo/a" }),
    ],
  });

  await choose("Archive completed");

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

test("a late project list cannot open an archive prompt in a new conversation", async () => {
  const { tool, open, choose, update } = setup({
    readCompleted: { "/repo/a": 1 },
    scopeVersion: 1,
  });

  const read = Promise.withResolvers<unknown>();
  tool.mockReturnValueOnce(read.promise);
  await choose("Archive all");
  update({ scopeVersion: 2, conversation: "other" });
  read.resolve({ tasks: projectTasks });
  await read.promise;
  assert.equal(tool.mock.calls.length, 1);
  assert.equal(open.mock.calls.length, 0);
});
