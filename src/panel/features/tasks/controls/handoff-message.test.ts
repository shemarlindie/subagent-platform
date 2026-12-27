import { describe, expect, test } from "vitest";

import type { Task } from "../types.ts";
import { handoffMessage } from "./handoff-message.ts";

const task = {
  id: "task-one",
  title: "Review authentication",
  provider: "claude",
  status: "completed",
  repository: "/repo/auth",
  revision: "feature/auth",
  branch: "agent/task-one",
  description: "Review authentication handlers.",
  reply: { text: "Latest reply." },
} as Task;

describe("handoffMessage", () => {
  test("missing selected context directs retrieval without substituting the latest reply", () => {
    const message = handoffMessage(task, { id: 'older-"reply' });

    expect(message).toContain(JSON.stringify('older-"reply'));
    expect(message).toContain(task.branch);
    expect(message).toContain("get_message");
    expect(message).not.toContain("Latest reply.");
  });

  test("whole-task handoff retains the latest reply and task description", () => {
    const message = handoffMessage(task);

    expect(message).toContain(task.description);
    expect(message).toContain("Latest reply.");
    expect(message).toContain("list_messages");
    expect(message).toContain("send_message");
  });
});
