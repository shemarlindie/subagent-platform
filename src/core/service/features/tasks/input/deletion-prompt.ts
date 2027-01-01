import type {
  TaskDeletionPreview,
  TaskDeletionTarget,
} from "../../../../shared/tasks/deletion-contract.ts";

/** One line per task. Claude Code's terminal shows few lines and cuts their ends. */
function deletionEffects(target: TaskDeletionTarget) {
  const { title, pending, worktree, branch } = target;
  const queued = pending?.queued.length;
  const kept = target.retainedWorktree;

  const effects = [
    pending?.turn && "stops its current turn",
    queued && `discards its queued messages (${queued})`,
    worktree && "deletes its worktree with any uncommitted changes",
    branch && "deletes its branch",
    kept &&
      `keeps ${[kept.worktree, kept.branch].filter(Boolean).join(" and ")}, which can't be verified`,
  ].filter(Boolean);

  const name = "- " + JSON.stringify(title);

  return effects.length ? `${name}: ${effects.join(", ")}` : name;
}

/** Asks the user to approve deleting exactly what the preview lists. */
export function deletionPrompt({
  tasks,
  includeSession,
  sessionDeletion,
  confirmation,
}: TaskDeletionPreview) {
  // Only a worker session that can't be verified leaves a preview unconfirmable.
  if (!confirmation) throw new Error(sessionDeletion.message);

  const [subject, history, sessions] =
    tasks.length === 1
      ? ["this task", "its history", "worker session"]
      : [`these ${tasks.length} tasks`, "their history", "worker sessions"];

  const deleted = includeSession
    ? `${subject}, ${history}, ${sessions}, and any child sessions`
    : `${subject} and ${history}`;

  return {
    confirmation_required: {
      message: [
        `Permanently delete ${deleted}?`,
        ...tasks.map(deletionEffects),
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
