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
