import { expect, test } from "vitest";

import { deletionPrompt } from "./deletion-prompt.ts";

test("what matters most in the prompt fits a terminal's width", () => {
  const id = "task_5a68d537-4820-4c3d-b5d6-dc946bae68ad";

  const { message } = deletionPrompt({
    includeSession: true,
    sessionDeletion: { available: true },
    confirmation: "reviewed",
    tasks: [
      {
        id,
        title: "Long title ".repeat(10),
        repository: "/repo",
        worktree: "/worktrees/busy",
        worktreeWarning:
          "Codex exited unexpectedly. A command may still be running in this worktree.",
      },
      {
        id: "task_2",
        title: "Moved",
        repository: "/repo",
        retainedWorktree: { worktree: "/elsewhere", branch: "agent/moved" },
      },
    ],
  }).confirmation_required;

  const [summary, lost, moved] = message
    .split("\n")
    .map((line) => line.slice(0, 110));

  expect(summary).toMatch(
    /2 tasks, worker and child sessions.*branches, uncommitted worktree changes/,
  );

  expect(lost).toMatch(new RegExp(`${id}.*may still be running`));
  expect(moved).toContain("keeps /elsewhere and agent/moved");
});
