import type { GitState } from "../../../core/shared/tasks/model.ts";

type WorkspaceNoteInput = {
  git?: GitState;
  savedStrategy?: string;
  choice?: string;
  readOnly: boolean;
};

/** Git is a hint. Only startup knows whether a worktree is available. */
export function workspaceNote({
  git,
  savedStrategy,
  choice,
  readOnly,
}: WorkspaceNoteInput) {
  if (git !== "none" && git !== "no_commits") return undefined;

  if (choice === "worktree") {
    return {
      warning: true,
      message:
        "An isolated worktree requires a Git repository with at least one commit. We’ll check again at startup.",
    };
  }

  if (readOnly) return undefined;

  if (!choice && savedStrategy === "worktree") {
    return {
      warning: true,
      message:
        git === "none"
          ? "If this folder still has no Git at startup, tasks using the default at HEAD edit it directly. Git can’t undo those edits."
          : "If this repository still has no commits at startup, tasks using the default at HEAD edit the project folder directly.",
    };
  }

  return {
    warning: false,
    message:
      git === "none"
        ? "This folder has no Git. Edits apply directly and can't be undone with Git."
        : "No commits yet. Edits apply directly.",
  };
}
