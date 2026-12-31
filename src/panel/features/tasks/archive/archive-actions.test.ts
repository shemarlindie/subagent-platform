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
  const { actions, context, entries } = setupTaskActions();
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

test("archive hides eligible tasks immediately and keeps only confirmed changes for Undo and Redo", async () => {
  const tasks = [
    done("a", { title: "Done" }),
    done("b"),
    taskFixture("busy"),
    done("old", { archived_at: "then" }),
  ];

  const { archive, tool, archived, entries, snapshot } = setup(tasks, "b");
  const skipped = [{ task_id: "b", reason: "busy" }];
  tool.mockResolvedValueOnce({ task_ids: ["a"], unchanged: [], skipped });

  const saving = archive.setArchived(tasks, true);
  assert.deepEqual(archived(), ["a", "b", "old"]);
  const result = await saving;
  assert.deepEqual(archived(), ["a", "old"]);
  assert.deepEqual(result, { task_ids: ["a"], skipped });

  assert.equal(snapshot().selected, "b");
  assert.ok(snapshot().actionFailure);
  const [entry] = entries;
  assert.ok(entry);
  assert.equal(entry.label, "Archived “Done”");
  // The chat restored it first.
  tool.mockResolvedValueOnce({ task_ids: [], unchanged: ["a"], skipped: [] });
  tool.mockResolvedValue({ task_ids: ["a"], unchanged: [], skipped: [] });
  await entry.undo();
  await entry.redo();
  assert.equal(snapshot().selected, "b");

  assert.deepEqual(tool.mock.calls, [
    ["set_tasks_archived", { task_ids: ["a", "b"], archived: true }],
    ["set_tasks_archived", { task_ids: ["a"], archived: false }],
    ["set_tasks_archived", { task_ids: ["a"], archived: true }],
  ]);
});

test("only a confirmed archive closes the open task and Undo restores it after a refresh", async () => {
  const older = done("older", { created_at: "2026-01-01" });
  const open = done("open", { created_at: "2026-01-02" });
  const newer = done("newer", { created_at: "2026-01-03" });

  const { archive, tool, snapshot, entries, patch, archived } = setup(
    [newer, open, older],
    open.id,
  );

  tool.mockResolvedValueOnce({
    task_ids: [],
    unchanged: [],
    skipped: [{ task_id: "open", reason: "busy" }],
  });

  await archive.toggle(open);
  assert.equal(entries.length, 0);
  assert.ok(snapshot().actionFailure);
  assert.equal(snapshot().selected, open.id);

  tool.mockResolvedValue({ task_ids: ["open"], unchanged: [], skipped: [] });
  await archive.toggle(open);
  assert.equal(snapshot().selected, undefined);
  // Another request with the old row must see the change.
  await archive.toggle(open);
  assert.equal(tool.mock.calls.length, 2);

  patch({ tasks: [newer, older] });
  const [entry] = entries;
  assert.ok(entry);
  await entry.undo();

  assert.deepEqual(
    snapshot().tasks.map((task) => task.id),
    ["newer", "open", "older"],
  );

  assert.deepEqual(archived(), []);
  assert.equal(snapshot().selected, open.id);
});

test("archive restores failed batches and keeps successful ones undoable", async () => {
  const tasks = Array.from({ length: 1001 }, (_, index) => done(String(index)));

  const ids = tasks.slice(0, 1000).map((task) => task.id);
  const error = new Error("offline");

  const { archive, tool, archived, entries } = setup(tasks);
  tool.mockRejectedValue(error);
  tool.mockResolvedValueOnce({ task_ids: ids, unchanged: [], skipped: [] });

  assert.deepEqual(await archive.setArchived(tasks, true), {
    task_ids: ids,
    skipped: [],
    failure: { count: 1, error },
  });

  assert.deepEqual(archived(), ids);
  const [entry] = entries;
  assert.ok(entry);
  tool.mockResolvedValueOnce({ task_ids: ids, unchanged: [], skipped: [] });
  await entry.undo();
  assert.deepEqual(archived(), []);

  assert.deepEqual(
    tool.mock.calls.map(([, args]) => [
      args.archived,
      (args.task_ids as string[]).length,
    ]),
    [
      [true, 1000],
      [true, 1],
      [false, 1000],
    ],
  );

  await assert.rejects(archive.setArchived(tasks, true), /offline/);
  assert.deepEqual(archived(), []);
});
