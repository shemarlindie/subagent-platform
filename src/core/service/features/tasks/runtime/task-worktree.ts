import type { Task } from "../../../../shared/tasks/model.ts";
import type { WorkspacePlan } from "../../workspaces/worktree-plan.ts";
import { worktreeClaimed } from "../storage/task-rows.ts";
import type { Control } from "./control.ts";

export function planWorkspace(c: Control, task: Task) {
  return c.workspaces.plan(
    task,
    c.settings.shared(task.owner).task.worktree_branch_prefix,
    (branch, path) => worktreeClaimed(c.store.database.orm, branch, path),
  );
}

/** An active turn owns its task. A queued checkout reloads it to preserve edits and interrupts during Git. */
export async function checkout(
  c: Control,
  t: Task,
  plan: WorkspacePlan,
  check?: () => void,
) {
  const from = await c.workspaces.materialize(t, plan, check);
  const task = t.status === "queued" ? c.store.get(t.id, t.owner) : t;
  task.workspace = t.workspace;
  task.branch = t.branch;
  task.base_commit = t.base_commit;
  delete task.workspace_removed;
  delete task.branch_deleted;

  c.store.transaction(() => {
    c.store.save(task);
    if (from) c.store.event(task, "task.worktree_recreated", { from });
  });

  return { task, from };
}

/**
 * Runs a change to a stopped task's worktree or branch. A message sent
 * meanwhile stays queued, and its turn starts once the change finishes.
 */
async function changeWorktree<T>(
  c: Control,
  owner: string,
  id: string,
  change: (t: Task) => Promise<T>,
) {
  const t = c.idleWorktreeTask(owner, id);

  try {
    return await c.worktreeChanges.track(id, change(t));
  } finally {
    c.schedule();
  }
}

/**
 * Removes a task's worktree and keeps its branch. With uncommitted changes, it
 * removes nothing and lists them, unless `force` is set.
 */
export function removeTaskWorktree(
  c: Control,
  owner: string,
  id: string,
  force = false,
  crashTurn?: number,
  changesVersion?: string,
) {
  return changeWorktree(c, owner, id, async (t) => {
    if (t.error_code === "execution_lost" && t.turn !== crashTurn) {
      return {
        status: "confirmation_required" as const,
        warning: t.error,
        crash_turn: t.turn,
      };
    }

    const result = await c.workspaces.removeWorktree(t, force, changesVersion);

    if (result.status === "removed") {
      // A message sent during the removal changed the stored task.
      const current = c.store.get(id, owner);
      current.workspace_removed = true;
      c.store.save(current);

      c.store.event(current, "task.worktree_removed", {
        path: current.workspace,
        branch: current.branch,
        forced: force,
      });
    }

    return result;
  });
}

/** Deletes a task's branch, once its worktree is removed. */
export function deleteTaskBranch(c: Control, owner: string, id: string) {
  return changeWorktree(c, owner, id, async (t) => {
    await c.workspaces.deleteBranch(t);
    const current = c.store.get(id, owner);
    current.branch_deleted = true;
    c.store.save(current);
    c.store.event(current, "task.branch_deleted", { branch: current.branch });

    return { status: "deleted" as const };
  });
}
