import assert from "node:assert/strict";

import { test } from "vitest";

import { setup, task } from "./controller-test-harness.ts";

test("each task remembers its tab across switching tasks and closing the inspector", async () => {
  const { controller, transport } = setup();
  transport.tasks = [task("a"), task("b"), task("new")];
  await controller.start();

  await controller.selection.select("a");
  controller.selection.setTab("activity");
  await controller.selection.select("b");
  assert.equal(controller.getSnapshot().tab, "chat");

  await controller.selection.select("a");
  assert.equal(controller.getSnapshot().tab, "activity");
  controller.selection.back();
  await controller.selection.select("a");
  assert.equal(controller.getSnapshot().tab, "activity");

  await controller.selection.select("new");
  assert.equal(controller.getSnapshot().tab, "chat");
  await controller.selection.select("b");
  assert.equal(controller.getSnapshot().tab, "chat");
});

test("host selections restore a task's remembered tab unless they explicitly request another", async () => {
  const { controller, transport } = setup();
  transport.tasks = [task("a"), task("b")];
  await controller.start();
  await controller.selection.select("a");
  controller.selection.setTab("activity");
  await controller.selection.select("b");

  controller.applyScope(
    {
      panel_scope: { conversation_id: null },
      panel_selection: { task_id: "a" },
    },
    false,
  );

  assert.equal(controller.getSnapshot().tab, "activity");

  controller.applyScope(
    {
      panel_scope: { conversation_id: null },
      panel_selection: { task_id: "a", tab: "chat" },
    },
    false,
  );

  assert.equal(controller.getSnapshot().tab, "chat");
  await controller.selection.select("b");
  await controller.selection.select("a");
  assert.equal(controller.getSnapshot().tab, "chat");
});
