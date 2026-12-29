import { randomUUID } from "node:crypto";

import {
  projectWait,
  type ProjectReview,
  type ReviewAnswer,
} from "../../../../shared/projects/project-review.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import type { Provider } from "../../providers/types.ts";
import type { Control } from "./control.ts";
import {
  inspectTask,
  reviewedScope,
  sourceChanged,
  type TaskInspection,
} from "./project-check.ts";
import { clearSession } from "./turn-startup.ts";

/** The previous turn remains intact while the next one waits outside the runnable queue. */
export function holdProject(task: Task, review: ProjectReview) {
  task.status = "waiting";
  task.waiting_reason = projectWait;
  task.project_review = review;
}

/** Check an idle task before accepting its next message into the runnable queue. */
export async function reviewFollowUp(c: Control, task: Task) {
  const provider = c.providers.get(task.provider);
  if (!provider?.projectSettings) return;

  try {
    return (await inspectTask(c, provider, task)).review;
  } catch (error) {
    return retryReview(task, error);
  }
}

export function retryReview(task: Task, reason: unknown): ProjectReview {
  const { provider, repository, workspace } = task;

  const error =
    reason instanceof Error ? reason.message : "Check this project and retry.";

  return {
    id: randomUUID(),
    group: task.id,
    kind: "retry",
    provider,
    repository,
    source: reviewedScope(task)?.source ?? repository,
    workspace,
    saved: !!task.project_review?.saved,
    error,
  };
}

/** Only accept a choice the user saw, including a deliberate server switch value. */
export function checkAnswer(
  shown: ProjectReview | undefined,
  answer: ReviewAnswer,
) {
  const offersServers = answer.action === "allow" && !!shown?.offer_servers;

  if (
    !shown ||
    (answer.action !== "cancel" && shown.kind !== answer.action) ||
    (shown.servers_off && answer.servers) ||
    offersServers !== (answer.servers !== undefined)
  ) {
    throw new Error("Choose one of the offered project settings options.");
  }
}

/** Recheck the whole group before saving one choice or opening individual tasks. */
export async function decideProject(
  c: Control,
  provider: Provider,
  tasks: Task[],
  { action, servers }: ReviewAnswer,
  checkCurrent: () => void,
) {
  if (action === "retry" || action === "continue") return;

  const inspected = await Promise.all(
    tasks.map(async (task) => {
      const shown = task.project_review;
      const entry = await inspectTask(c, provider, task);
      const actual = entry.review;

      if (
        !shown ||
        !actual ||
        actual.group !== shown.group ||
        shown.kind !== action ||
        actual.kind !== action ||
        actual.workspace !== shown.workspace ||
        actual.revision !== shown.revision
      ) {
        throw new Error(
          "Project settings changed. Check the current choices and retry.",
        );
      }

      return { task, entry, shown };
    }),
  );

  const check = () => {
    checkCurrent();
    for (const { entry } of inspected) entry.check();
  };

  check();

  if (action === "restricted" || action === "worktree") {
    for (const { task, entry } of inspected) task.pending_opening = entry.scope;

    return;
  }

  const [first] = inspected;
  if (!first) throw new Error("Choose a request to review.");
  const { task, entry, shown } = first;
  const { key, scope } = entry;

  if (action === "allow") {
    const approvals = c.projects?.approvals;

    if (!approvals || !provider.projectSettings?.localApprovalPause) {
      throw new Error("Local approval is unavailable.");
    }

    c.store.transaction(() => {
      check();

      approvals.allow(
        key,
        scope.identity,
        task.project ?? undefined,
        servers ?? false,
      );
    });

    c.projectSettingsChanged(provider.id, task.repository, task.owner);
  } else {
    await trustFolder(provider, entry, check);
  }

  for (const { shown } of inspected) shown.saved = true;
  c.reviews.approvalSaved(task.owner, shown);
}

async function trustFolder(
  provider: Provider,
  { key, scope, trustVersion }: TaskInspection,
  check: () => void,
) {
  const trust = provider.folderTrust;

  if (
    !trust ||
    !scope.home ||
    trustVersion === undefined ||
    scope.trust !== null
  ) {
    throw new Error("Check the folder's current trust before continuing.");
  }

  const result = await trust.write(
    { repository: key.repository, choice: "trusted", version: trustVersion },
    check,
    scope.home,
  );

  if (result.error || result.folder_trust.effective !== "trusted") {
    throw new Error(result.error ?? "Codex could not verify folder trust.");
  }
}

/** Resuming an older session must not restore settings or server context the user withdrew. */
export function applyScope(
  c: Control,
  provider: Provider,
  t: Task,
  scope: TaskInspection["scope"],
) {
  const previous = t.project_scope;

  if (
    t.turn &&
    (!previous ||
      sourceChanged(previous, scope) ||
      (previous.settings && !scope.settings) ||
      (previous.servers && !scope.servers) ||
      (previous.skills && !scope.skills) ||
      (previous.settings && previous.approval_id !== scope.approval_id))
  ) {
    c.prompts.limitHistory(t);
    clearSession(t);
    delete t.session_owner;
    delete t.plan;
  }

  delete t.pending_opening;
  t.project_scope = scope;
  provider.projectSettings?.apply(t, scope);
}
