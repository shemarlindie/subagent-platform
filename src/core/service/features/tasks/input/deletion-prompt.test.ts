import { expect, test } from "vitest";

import { deletionPrompt } from "./deletion-prompt.ts";

test("the prompt says what each task loses, stops, and keeps", () => {
  const { message } = deletionPrompt({
    includeSession: true,
    sessionDeletion: { available: true },
    confirmation: "reviewed",
    tasks: [
      { id: "plain", title: "Plain", repository: "/repo" },
      {
        id: "busy",
        title: "Busy",
        repository: "/repo",
        worktree: "/worktrees/busy",
        branch: "subagent/busy",
        pending: { turn: true, queued: ["Next", "Then"] },
      },
      {
        id: "moved",
        title: "Moved",
        repository: "/repo",
        retainedWorktree: { worktree: "/elsewhere", branch: "subagent/moved" },
      },
    ],
  }).confirmation_required;

  expect(message.split("\n")).toEqual([
    "Permanently delete these 3 tasks, their history, worker sessions, and any child sessions?",
    '- "Plain"',
    '- "Busy": stops its current turn, discards its queued messages (2), deletes its worktree with any uncommitted changes, deletes its branch',
    '- "Moved": keeps /elsewhere and subagent/moved, which can\'t be verified',
  ]);
});
