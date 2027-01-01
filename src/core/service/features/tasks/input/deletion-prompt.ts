import cliTruncate from "cli-truncate";

import type {
  TaskDeletionPreview,
  TaskDeletionTarget,
} from "../../../../shared/tasks/deletion-contract.ts";

/**
 * Shortens the title so Claude Code still shows what is deleted. Its prompt fits
 * 74 columns of text in an 80-column terminal.
 */
function taskLine(target: TaskDeletionTarget) {
  const { pending, retainedWorktree: kept } = target;

  const title = cliTruncate(JSON.stringify(target.title), 26, {
    truncationCharacter: '…"',
  });

  const worktree = target.worktreeWarning
    ? "worktree (may be in use)"
    : "worktree";

  const deleted = [target.branch && "branch", target.worktree && worktree]
    .filter(Boolean)
    .join(" and ");

  const effects = [
    pending?.turn && "stops its turn",
    deleted && `deletes ${deleted}`,
    pending?.queued.length && "discards queued messages",
    kept &&
      `keeps ${[kept.worktree, kept.branch].filter(Boolean).join(" and ")}, which can't be verified`,
    target.id,
  ]
    .filter(Boolean)
    .join(", ");

  return `- ${title}: ${effects}`;
}

/**
 * Asks the user to approve deleting exactly what the preview lists. The first
 * line covers everything that can be lost, worst first, because Claude Code's
 * terminal cuts long lines and lists, and work can start while the prompt is open.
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
  const sessions = includeSession ? ", worker sessions, child sessions" : "";

  return {
    confirmation_required: {
      message: [
        `Permanently delete ${count}, uncommitted worktree changes${sessions}, pending work, branches, worktrees, and history?`,
        ...tasks.map(taskLine),
      ].join("\n"),
      answer: {
        task_ids: tasks.map((task) => task.id),
        delete_agent_task: includeSession,
        confirmation,
      },
    },
    next_step: "Nothing was deleted. Don't ask again unless the user wants to.",
  };
}
