import { randomUUID } from "node:crypto";

import type {
  ApprovalChange,
  ApprovalView,
} from "../../../../shared/projects/project-approval.ts";
import {
  projectWait,
  type ProjectReview,
  type ReviewAnswer,
} from "../../../../shared/projects/project-review.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import type { Provider } from "../../providers/types.ts";
import type { Control } from "./control.ts";
import { inspectProject, inspectTask, sourceChanged } from "./project-check.ts";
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
  const { provider, repository, workspace } = task;

  const error =
    reason instanceof Error ? reason.message : "Check this project and retry.";

  return {
    id: randomUUID(),
    group: task.id,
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

  return (
    shown &&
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
  // These answers ask to recheck the start without changing any settings.
  if (answer.action === "retry" || answer.action === "continue") return false;

  const inspected = await Promise.all(
    tasks.map(async (task) => {
      const entry = await inspectTask(c, provider, task);

      if (!matches(task, entry)) {
        throw new Error(
          "Project settings changed. Check the current choices and retry.",
        );
      }

      return { task, entry };
    }),
  );

  const [first] = inspected;
  if (!first) throw new Error("Choose a request to review.");

  const check = () => {
    checkCurrent();
    for (const { entry } of inspected) entry.check();
  };

  check();

  if (answer.action === "allow" || answer.action === "trust") {
    const { entry, task } = first;
    await saveDecision(c, provider, entry, task.project, answer, check);
    if (entry.review) c.reviews.approvalSaved(task.owner, entry.review);

    return true;
  }

  if (answer.action === "restricted" || answer.action === "worktree") {
    for (const { task, entry } of inspected) {
      applyScope(c, provider, task, entry.scope);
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

  t.project_scope = scope;
  provider.projectSettings?.apply(t, scope);
}

/** Read provider switches with the saved choices, including changes from another panel. */
export async function projectApprovals(c: Control, owner: string) {
  const approvals = c.projects?.approvals.list(owner) ?? [];
  const settings = c.settings.shared(owner).providers;

  return Promise.all(
    approvals.map(async (approval): Promise<ApprovalView> => {
      const { provider, repository } = approval;
      const gate = c.providers.get(provider)?.projectSettings;
      if (!gate?.local) return { ...approval, paused: "settings" };

      const state = await gate.inspect({
        repository,
        approval,
        settings: settings[provider],
      });

      if (state.settings_off) return { ...approval, paused: "settings" };

      return state.offer_servers
        ? approval
        : { ...approval, paused: "servers" };
    }),
  );
}

/** Change one already approved checkout. Revocation also works when its path is unavailable. */
export async function changeProjectApproval(
  c: Control,
  owner: string,
  change: ApprovalChange,
) {
  const { provider, repository, version, servers } = change;
  const key = { owner, provider, repository };
  const approvals = c.projects?.approvals;
  if (!approvals) throw new Error("Local approval is unavailable.");

  if (servers === null) {
    approvals.change(key, version, null);
  } else {
    const worker = c.providers.get(provider);

    if (!worker?.projectSettings?.local) {
      throw new Error("This worker does not use local project approvals.");
    }

    const current = await inspectProject(c, worker, owner, repository);

    if (!current.state.offer_servers) {
      throw new Error(
        "Enable project settings and MCP servers before changing this choice.",
      );
    }

    c.store.transaction(() => {
      current.check();
      approvals.change(key, version, servers);
    });
  }

  c.projectSettingsChanged();

  const active = servers
    ? []
    : [...c.active.values()].flatMap(({ task }) =>
        task.owner === owner &&
        task.provider === provider &&
        task.repository === repository
          ? [{ task_id: task.id, title: task.title, turn: task.turn }]
          : [],
      );

  return { active };
}
