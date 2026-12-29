import type { GitState } from "../../../core/shared/tasks/model.ts";
import type { DelegateValues } from "./delegate-values.ts";

type WorkspaceNoteInput = {
  git?: GitState;
  strategy?: DelegateValues["workspace_strategy"];
  readOnly: boolean;
};

/** Git is a hint. Only startup knows whether a worktree is available. */
export function workspaceNote({ git, strategy, readOnly }: WorkspaceNoteInput) {
  if (git !== "none" && git !== "no_commits") return undefined;

  if (strategy === "worktree") {
    return {
      warning: true,
      message:
        "An isolated worktree requires a Git commit. To work here directly, choose Project folder in Advanced task.",
    };
  }

  if (readOnly || !strategy) return undefined;

  return {
    warning: false,
    message:
      git === "none"
        ? "This folder has no Git. Edits apply directly and can't be undone with Git."
        : "No commits yet. Edits apply directly.",
  };
}
