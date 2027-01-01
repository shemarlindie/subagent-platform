import { onTestFinished } from "vitest";

import { testTask } from "../../../../../../tests/support/task.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { Store } from "./store.ts";
import { setTasksRead } from "./task-read-state.ts";

/** Opens a fresh SQLite store and closes it after the test. */
export function testStore() {
  const store = new Store(":memory:");
  onTestFinished(() => store.close());

  return store;
}

export function storageTask(id: string, status: Task["status"]) {
  return testTask({ id, status });
}

/** Marks a task read through `event_id`, or through everything so far. */
export function markRead(
  store: Store,
  { id, owner }: Task,
  event_id = store.lastEventId(id),
) {
  setTasksRead(store, owner, [{ task_id: id, read: true, event_id }]);
}

export function markUnread(
  store: Store,
  { id, owner }: Task,
  event_id?: number,
) {
  setTasksRead(store, owner, [{ task_id: id, read: false, event_id }]);
}
