import type {
  TaskDeletionPreview,
  TaskDeletionTarget,
} from "../../../../shared/tasks/deletion-contract.ts";

/** Keeps the ID and any warning ahead of the title, which can be long. */
function taskLine(target: TaskDeletionTarget) {
  const kept = target.retainedWorktree;

  return [
    "- " + target.id,
    target.worktreeWarning,
    JSON.stringify(target.title),
    target.pending && "pending work",
    target.worktree && "worktree",
    target.branch && "branch",
    kept &&
      `keeps ${[kept.worktree, kept.branch].filter(Boolean).join(" and ")}, which can't be verified`,
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Asks the user to approve deleting exactly what the preview lists. The first
 * line covers everything that can be lost, because Claude Code's terminal cuts
 * long lines and lists, and work can start while the prompt is open.
 */
export function deletionPrompt({
  tasks,
  includeSession,
  sessionDeletion,
  confirmation,
}: TaskDeletionPreview) {
  // Only a worker session that can't be verified leaves a preview unconfirmable.
  if (!confirmation) throw new Error(sessionDeletion.message);

  const count = tasks.length === 1 ? "1 task" : `${tasks.length} tasks`;
  const sessions = includeSession ? ", worker and child sessions" : "";

  return {
    confirmation_required: {
      message: [
        `Permanently delete ${count}${sessions}, pending work, branches, uncommitted worktree changes, worktrees, and history?`,
        ...tasks.map(taskLine),
      ].join("\n"),
      answer: {
        task_ids: tasks.map((task) => task.id),
        delete_agent_task: includeSession,
        confirmation,
      },
    },
    next_step: "Nothing was deleted.",
  };
}
