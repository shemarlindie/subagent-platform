import { testTask } from "../../../../../tests/support/task.ts";
import { decodedEvent } from "../../events/decode.ts";
import type { Task } from "../model.ts";

/** A parent request followed by a second turn. */
export function conversationTask(description: string): Task {
  return testTask({
    id: "task",
    description,
    title: description,
    created_by: "parent",
    status: "completed",
    created_at: "",
    updated_at: "",
    turn: 2,
  });
}

export const event = (
  id: number,
  type: string,
  data: Record<string, unknown>,
) => decodedEvent({ id, task_id: "task", type, timestamp: "", data });
