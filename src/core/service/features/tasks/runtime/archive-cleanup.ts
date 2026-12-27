import type { Task } from "../../../../shared/tasks/model.ts";
import { logError } from "../../../platform/logging/logger.ts";
import type { Control } from "./control.ts";
import { recordTaskTiming } from "./timing.ts";

/** How long an archived task keeps its worktree and files. */
export const ARCHIVE_CLEANUP_DELAY_MS = 60 * 60 * 1000;

/** How often the service looks for archives due for cleanup. */
export const ARCHIVE_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Cleans up tasks archived at least an hour before `now`, oldest first and one
 * at a time, until shutdown: removes their pin, staged visual files, empty
 * data folders, and their worktree when it has no uncommitted changes,
 * keeping the branch and published visuals. A task that is running, or has a
 * worktree or provider session change pending, waits for a later sweep.
 * Nothing awaits it in production, so each task's failure is logged and never
 * thrown.
 */
export async function cleanArchivedTasks(c: Control, now = Date.now()) {
  const before = new Date(now - ARCHIVE_CLEANUP_DELAY_MS).toISOString();
  const started = performance.now();
  let worktrees = 0;
  let removed = 0;

  for (const { task_id: id, archived_at, owner } of c.archive.dueForCleanup(
    before,
  )) {
    if (c.stopped) break;

    try {
      // An unarchive, a later archive or a deletion can come first.
      if (!c.archive.awaitsCleanup(id, archived_at)) continue;
      const task = c.store.get(id, owner);
      if (!c.canCleanArchive(task)) continue;

      // An unarchive restores the task, but not its pin.
      c.pins.setPins(owner, [{ task_id: id, pinned: false }]);
      c.visuals.discardStaged(id);
      c.taskData.prune(id);

      if (
        task.workspace_strategy === "worktree" &&
        task.workspace &&
        !task.workspace_removed &&
        !task.project_cancelled &&
        task.error_code !== "execution_lost"
      ) {
        worktrees++;

        // Hold queued turns and deletion until the removal is saved.
        try {
          if (
            await c.worktreeChanges.track(id, removeArchivedWorktree(c, task))
          ) {
            removed++;
          }
        } finally {
          c.schedule();
        }
      }

      c.archive.cleaned(id, archived_at);
    } catch (error) {
      logError("task.archive_cleanup_failed", error, { task_id: id });
    }
  }

  if (!worktrees) return;

  recordTaskTiming({
    phase: "archive_cleanup",
    duration_ms: performance.now() - started,
    worktree_count: worktrees,
    removed_count: removed,
  });
}

async function removeArchivedWorktree(c: Control, task: Task) {
  if (!(await c.workspaces.removeCleanWorktree(task))) return false;

  // A follow-up may have changed the task while Git ran.
  const current = c.store.get(task.id, task.owner);
  current.workspace_removed = true;
  c.store.save(current);

  c.store.event(current, "task.worktree_removed", {
    path: current.workspace,
    branch: current.branch,
    forced: false,
  });

  return true;
}
