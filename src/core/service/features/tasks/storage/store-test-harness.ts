import { onTestFinished } from "vitest";

import { startSchema, type Task } from "../../../../shared/tasks/model.ts";
import { Store } from "./store.ts";

/** Opens a fresh SQLite store and closes it after the test. */
export function testStore(path = ":memory:") {
  const store = new Store(path);
  onTestFinished(() => store.close());

  return store;
}

/** Builds an unsaved task with fresh queues for storage tests. */
export function storageTask(id: string, status: Task["status"]): Task {
  return {
    ...startSchema.parse({
      provider: "claude",
      repository: "/repo",
      description: "Review",
    }),
    title: "Review",
    id,
    owner: "alice",
    status,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    created_by: "user",
    pending_steers: [],
    queue: [],
    turn: 1,
    runtime_ms: 0,
  };
}
