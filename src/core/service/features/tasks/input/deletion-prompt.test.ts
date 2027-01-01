import { expect, test } from "vitest";

import { deletionPrompt } from "./deletion-prompt.ts";

test("what matters most in the prompt fits a terminal's width", () => {
  const { message } = deletionPrompt({
    includeSession: true,
    sessionDeletion: { available: true },
    confirmation: "reviewed",
    tasks: [
      {
        id: "task_1",
        title: 'Review "start" and "stop" logs',
        repository: "/repo",
        worktree: "/worktrees/busy",
        branch: "agent/busy",
        pending: { turn: true, queued: ["Then run the tests"] },
      },
      {
        id: "task_2",
        title: "Long title ".repeat(10),
        repository: "/repo",
        worktree: "/worktrees/crashed",
        branch: "agent/crashed",
        worktreeWarning:
          "Codex exited unexpectedly. A command may still be running in this worktree.",
      },
      {
        id: "task_3",
        title: "Moved",
        repository: "/repo",
        retainedWorktree: { worktree: "/elsewhere", branch: "agent/moved" },
      },
    ],
  }).confirmation_required;

  const [summary, busy, crashed, moved] = message
    .split("\n")
    .map((line) => line.slice(0, 74));

  expect(summary).toMatch(
    /3 tasks, uncommitted worktree changes, worker sessions/,
  );

  expect(busy).toContain("stops its turn, deletes branch and worktree");
  expect(crashed).toContain("deletes branch and worktree (may be in use)");
  expect(moved).toContain("keeps /elsewhere and agent/moved");
});
