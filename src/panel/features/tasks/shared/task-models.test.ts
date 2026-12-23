import { expect, test } from "vitest";

import {
  deferred,
  flush,
  setup,
  task,
} from "../../../app/state/controller-test-harness.ts";
import type { Task } from "../types.ts";
import { taskModelsKey } from "./task-models.ts";

test("a task's models are read once per change, and a stale or failed read is replaced", async () => {
  const { controller, transport } = setup();
  const stale = deferred<unknown>();
  const answers = [stale.promise, Promise.reject(new Error("Not ready"))];
  const models = [{ value: "opus", displayName: "Opus", description: "" }];
  let reads = 0;

  transport.handler = (name) =>
    name === "app_list_task_models"
      ? (answers[reads++] ?? { models })
      : undefined;

  const codex = (
    options: Record<string, unknown>,
    status: Task["status"] = "running",
  ): Task => ({
    ...task("task-1"),
    provider: "codex",
    provider_options: { codex: options },
    status,
  });

  const reader = controller.taskDetails.models;
  const saved = codex({ project_config: false });
  const shown = () => controller.getSnapshot().taskModels[taskModelsKey(saved)];

  await controller.start();
  reader.follow(saved);
  // What the session reports doesn't change what the task is offered.
  reader.follow(codex({ project_config: false, speed: { turn: 1 } }));
  expect(reads).toBe(1);

  transport.projects = [{ repository: "/repo", kind: "repository" }];
  await controller.refresh();
  reader.follow(saved);
  expect(reads).toBe(2);
  stale.resolve({ models: [] });
  await flush();
  expect(shown()).toBeUndefined();

  reader.follow({ ...saved, status: "completed" });
  await flush();
  expect(shown()).toEqual(models);

  reader.follow(codex({ project_config: true }, "completed"));
  expect(reads).toBe(4);
});
