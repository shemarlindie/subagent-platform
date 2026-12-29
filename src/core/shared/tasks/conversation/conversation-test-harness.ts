import { decodedEvent } from "../../events/decode.ts";
import { startSchema, type Task } from "../model.ts";

/** A parent request followed by a second turn. */
export function conversationTask(description: string): Task {
  return {
    ...startSchema.parse({
      provider: "claude",
      repository: "/repo",
      description,
    }),
    id: "task",
    title: description,
    owner: "alice",
    created_by: "parent",
    status: "completed",
    created_at: "",
    updated_at: "",
    pending_steers: [],
    queue: [],
    turn: 2,
    runtime_ms: 0,
  };
}

export const event = (
  id: number,
  type: string,
  data: Record<string, unknown>,
) => decodedEvent({ id, task_id: "task", type, timestamp: "", data });
