import { startSchema, type Task } from "../../src/core/shared/tasks/model.ts";

/** Build an unsaved task with schema defaults and a fresh budget and queues. */
export function testTask(
  fields: Pick<Task, "id" | "status"> & Partial<Task>,
): Task {
  return {
    ...startSchema.parse({
      provider: "claude",
      repository: "/repo",
      description: "Review",
    }),
    title: "Review",
    owner: "alice",
    created_by: "user",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    pending_steers: [],
    queue: [],
    turn: 1,
    runtime_ms: 0,
    ...fields,
  };
}
