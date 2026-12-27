import { isDeepStrictEqual } from "node:util";

import type { Task } from "../../../../shared/tasks/model.ts";
import type { Provider } from "../../providers/types.ts";
import type { Control } from "./control.ts";
import { inspectTask } from "./project-check.ts";
import { applyScope, holdProject, retryReview } from "./project-decision.ts";
import { checkout } from "./task-worktree.ts";

/** Only a verified task can take a slot, advance its turn and begin spending its budget. */
export async function checkQueuedProject(
  c: Control,
  provider: Provider,
  queued: Task,
  pending: () => boolean,
) {
  const live = () => {
    if (c.stopped || !pending()) return;
    const task = c.store.find(queued.id, queued.owner);

    return task?.status === "queued" && task.turn === queued.turn
      ? task
      : undefined;
  };

  try {
    let result = await inspectTask(c, provider, queued);
    const current = live();
    if (!current) return;

    if (!result.review && result.plan?.commit) {
      result.check();

      const { task: prepared } = await checkout(c, current, result.plan, () => {
        if (!live()) throw new Error("This start was stopped.");
        result.check();
      });

      if (!live()) return;
      result = await inspectTask(c, provider, prepared);

      if (result.plan?.commit) {
        throw new Error("The task worktree is still missing.");
      }
    }

    const task = live();
    if (!task) return;
    result.check();

    if (result.review) {
      holdProject(task, result.review);
      c.store.save(task);

      return;
    }

    applyScope(c, provider, task, result.scope);

    return { task, check: result.check };
  } catch (error) {
    const task = live();

    if (task) {
      holdProject(task, retryReview(task, error));
      c.store.save(task);
    }

    return undefined;
  }
}

/** A different scope needs a fresh start. A failed inspection can be retried. */
export async function launchMatches(c: Control, t: Task, provider: Provider) {
  if (!provider.projectSettings) return true;
  const { review, scope, plan } = await inspectTask(c, provider, t);

  return !review && !plan?.commit && isDeepStrictEqual(scope, t.project_scope);
}

/** Catch changes during policy discovery or session validation before the provider receives input. */
export async function verifyLaunch(c: Control, t: Task, provider: Provider) {
  if (!(await launchMatches(c, t, provider))) {
    throw new Error(
      "Project settings changed before launch. Retry to check the current settings.",
    );
  }
}
