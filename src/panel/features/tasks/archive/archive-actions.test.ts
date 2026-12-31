import assert from "node:assert/strict";

import { test } from "vitest";

import { task as taskFixture } from "../../../app/state/controller-test-harness.ts";
import type { Task } from "../../../app/state/types.ts";
import { setupTaskActions } from "../controls/task-actions-test-harness.ts";

const done = (id: string, patch?: Partial<Task>): Task => ({
  ...taskFixture(id),
  status: "completed",
  ...patch,
});

function setup(tasks: Task[], selected?: string) {
  const { actions, context, entries } = setupTaskActions(
    async (_name, { task_ids }) => ({ task_ids, unchanged: [], skipped: [] }),
  );

  context.patch({ tasks, selected });

  return {
    archive: actions.archive,
    entries,
    ...context,
    archived: () =>
      context
        .snapshot()
        .tasks.filter((task) => task.archived_at)
        .map((task) => task.id),
  };
}

test("archive hides eligible tasks immediately and keeps only confirmed changes for Undo", async () => {
  const tasks = [
    done("a"),
    done("b"),
    taskFixture("busy"),
    done("old", { archived_at: "then" }),
  ];

  const { archive, tool, archived, entries, snapshot } = setup(tasks, "b");
  const skipped = [{ task_id: "b", reason: "busy" }];
  tool.mockResolvedValueOnce({ task_ids: ["a"], unchanged: [], skipped });

  const saving = archive.setArchived(tasks, true);
  assert.deepEqual(archived(), ["a", "b", "old"]);
  await saving;
  assert.deepEqual(archived(), ["a", "old"]);
  assert.equal(snapshot().selected, "b");
  assert.ok(snapshot().actionFailure);

  // The chat restored it first.
  tool.mockResolvedValueOnce({ task_ids: [], unchanged: ["a"], skipped: [] });
  await entries[0]?.undo();

  assert.deepEqual(tool.mock.calls, [
    ["set_tasks_archived", { task_ids: ["a", "b"], archived: true }],
    ["set_tasks_archived", { task_ids: ["a"], archived: false }],
  ]);
});

test("archiving the open task closes it, and Undo reopens it after a refresh", async () => {
  const older = done("older", { created_at: "2026-01-01" });
  const open = done("open", { created_at: "2026-01-02" });
  const newer = done("newer", { created_at: "2026-01-03" });

  const { archive, tool, snapshot, entries, patch, archived } = setup(
    [newer, open, older],
    open.id,
  );

  await archive.toggle(open);
  assert.equal(snapshot().selected, undefined);
  // Another request with the old row must see the change.
  await archive.toggle(open);
  assert.equal(tool.mock.calls.length, 1);

  patch({ tasks: [newer, older] });
  await entries[0]?.undo();

  assert.deepEqual(
    snapshot().tasks.map((task) => task.id),
    ["newer", "open", "older"],
  );

  assert.deepEqual(archived(), []);
  assert.equal(snapshot().selected, open.id);
});
