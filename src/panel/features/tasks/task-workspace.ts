import type { Snapshot, Task } from "../../app/state/types.ts";
import {
  saveStrings,
  storedStrings,
} from "../../shared/utils/stored-strings.ts";
import { projectRemoved } from "../projects/selectors.ts";

export function canOpenTaskFiles(state: Snapshot, task: Task | undefined) {
  return Boolean(
    task?.workspace &&
    !task.workspace_removed &&
    !state.chat?.missing &&
    !projectRemoved(state, task),
  );
}

const fallbackNotices = "dw_dismissed_workspace_notices";

/** Which worktree warnings the user has dismissed on this host. */
export function dismissedFallbacks(storage?: Storage) {
  return storedStrings(fallbackNotices, storage);
}

export function dismissFallback(
  taskId: string,
  previous: ReadonlySet<string>,
  storage?: Storage,
) {
  const dismissed = new Set(previous).add(taskId);
  saveStrings(fallbackNotices, dismissed, storage);

  return dismissed;
}

/** Why a task that should have had a worktree edits its project directly. */
export function workspaceFallbackReason({ workspace_fallback }: Task) {
  if (workspace_fallback === "no_git") {
    return "Not isolated in a worktree. This folder has no Git, so edits apply directly.";
  }

  return workspace_fallback === "no_commits"
    ? "Not isolated in a worktree. This repository has no commits, so edits apply directly."
    : undefined;
}

/** A project-folder task with no commit to start from has no revision to show. */
export const hasRevision = (task: Task) =>
  task.workspace_strategy !== "current_repo" || !!task.base_commit;
