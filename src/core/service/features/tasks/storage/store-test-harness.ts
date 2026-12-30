import { onTestFinished } from "vitest";

import { testTask } from "../../../../../../tests/support/task.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { Store } from "./store.ts";

/** Opens a fresh SQLite store and closes it after the test. */
export function testStore() {
  const store = new Store(":memory:");
  onTestFinished(() => store.close());

  return store;
}

export function storageTask(id: string, status: Task["status"]) {
  return testTask({ id, status });
}
