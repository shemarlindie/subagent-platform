import { randomUUID } from "node:crypto";

import {
  projectWait,
  type ProjectReview,
  type ReviewAnswer,
} from "../../../../shared/projects/project-review.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import type { Provider } from "../../providers/types.ts";
import type { Control } from "./control.ts";
import { fingerprint, inspectTask } from "./project-check.ts";
import { resolveStart } from "./start-request.ts";
import { clearSession } from "./turn-startup.ts";

type Inspection = Awaited<ReturnType<typeof inspectTask>>;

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

export function retryReview(
  task: Task,
  reason: unknown,
  saved = false,
): ProjectReview {
  const { owner, provider, repository, workspace } = task;

  const error =
    reason instanceof Error ? reason.message : "Check this project and retry.";

  return {
    id: randomUUID(),
    group: fingerprint(owner, provider, repository, task.id),
    kind: "retry",
    provider,
    repository,
    source: task.project_scope?.source ?? repository,
    workspace,
    saved,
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
    offersServers !== (answer.servers !== undefined)
  ) {
    throw new Error("Choose one of the offered project settings options.");
  }
}

function matches(task: Task, inspection: Inspection) {
  const shown = task.project_review;
  const actual = inspection.review;
  if (!shown) return false;
  if (shown.kind === "retry" || shown.kind === "continue") return true;

  return (
    actual &&
    actual.group === shown.group &&
    actual.kind === shown.kind &&
    actual.workspace === shown.workspace &&
    actual.revision === shown.revision
  );
}

/** Save one reviewed worker decision for exactly these requests. No provider IO in SQLite. */
export async function decideProject(
  c: Control,
  provider: Provider,
  tasks: Task[],
  answer: ReviewAnswer,
  checkCurrent: () => void,
) {
  const inspected = await Promise.all(
    tasks.map((t) => inspectTask(c, provider, t)),
  );

  const [first] = inspected;
  if (!first) throw new Error("Choose a request to review.");

  const check = () => {
    checkCurrent();
    for (const entry of inspected) entry.check();
  };

  check();

  for (const [index, entry] of inspected.entries()) {
    const t = tasks[index];

    if (!t || !matches(t, entry)) {
      throw new Error(
        "Project settings changed. Check the current choices and retry.",
      );
    }
  }

  if (answer.action === "allow" || answer.action === "trust") {
    await saveDecision(c, provider, first, tasks[0]?.project, answer, check);
    if (first.review) c.reviews.approvalSaved(first.key.owner, first.review);

    return true;
  }

  if (answer.action === "restricted" || answer.action === "worktree") {
    for (const [index, t] of tasks.entries()) {
      const entry = inspected[index];

      if (entry) {
        applyScope(c, provider, t, { ...entry.scope, opening: entry.opening });
      }
    }
  }

  return false;
}

async function saveDecision(
  c: Control,
  provider: Provider,
  { key, scope, trustVersion }: Inspection,
  project: Task["project"],
  answer: ReviewAnswer,
  check: () => void,
) {
  if (answer.action === "allow") {
    const approvals = c.projects?.approvals;

    if (!approvals || !provider.projectSettings?.local) {
      throw new Error("Local approval is unavailable.");
    }

    c.store.transaction(() => {
      check();

      approvals.allow(
        key,
        scope.identity,
        project ?? undefined,
        answer.servers ?? false,
      );
    });

    c.projectSettingsChanged();

    return;
  }

  if (answer.action === "trust") {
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
}

/** A later stage can fail even after the user decision was safely persisted. */
export async function prepareStart(
  c: Control,
  provider: Provider,
  t: Task,
  checkCurrent: () => void,
  saved = false,
) {
  const gate = provider.projectSettings;
  let inspection: Inspection | undefined;

  try {
    inspection = gate ? await inspectTask(c, provider, t) : undefined;
  } catch (error) {
    holdProject(t, retryReview(t, error, saved));

    return;
  }

  if (inspection?.review) {
    holdProject(t, { ...inspection.review, saved });

    return;
  }

  const check = () => {
    checkCurrent();
    inspection?.check();
  };

  check();
  const defaults = c.settings.shared(t.owner);

  const effective = inspection
    ? gate?.discovery?.(defaults, inspection.scope)
    : undefined;

  const prepared = { ...t };

  const limited = await resolveStart(
    provider,
    prepared,
    effective ?? defaults,
    check,
  );

  check();

  if (inspection) {
    const current = await inspectTask(c, provider, t);

    if (current.review) {
      holdProject(t, { ...current.review, saved });

      return;
    }

    if (
      current.plan?.workspace !== inspection.plan?.workspace ||
      fingerprint(current.scope) !== fingerprint(inspection.scope)
    ) {
      throw new Error(
        "The settings source or revision changed during startup. Retry this request.",
      );
    }

    inspection = current;
  }

  Object.assign(t, prepared);
  if (inspection) applyScope(c, provider, t, inspection.scope);
  delete t.pending_start;
  delete t.project_review;
  delete t.waiting_reason;
  t.status = "queued";

  return { limited, check };
}

/** Resuming an older session must not restore settings or server context the user withdrew. */
export function applyScope(
  c: Control,
  provider: Provider,
  t: Task,
  scope: Inspection["scope"],
) {
  const previous = t.project_scope;

  if (
    t.turn &&
    (!previous ||
      previous.identity !== scope.identity ||
      previous.source !== scope.source ||
      previous.home !== scope.home ||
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

  t.project_scope = scope;
  delete t.folder_trust_pending;
  provider.projectSettings?.apply(t, scope);
}
