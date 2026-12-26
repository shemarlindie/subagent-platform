import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";

import type {
  ProjectReview,
  ProjectScope,
} from "../../../../shared/projects/project-review.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { checkoutIdentity } from "../../projects/approvals.ts";
import type { ProjectInspection } from "../../providers/project-settings.ts";
import type { Provider } from "../../providers/types.ts";
import { worktreeClaimed } from "../storage/task-rows.ts";
import type { Control } from "./control.ts";
import type { ProjectAccess } from "./project-guard.ts";

export function fingerprint(...fields: unknown[]) {
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

/** Check the actual worker and checkout without consulting a provider's credentials. */
export async function inspectProject(
  c: Control,
  provider: Provider,
  owner: string,
  repository: string,
  task?: Task,
) {
  const gate = provider.projectSettings;

  if (!gate) {
    throw new Error("Project settings are unavailable for this worker.");
  }

  const access: ProjectAccess = await (c.projects ?? c.workspaces).access(
    repository,
  );

  if (access.repository !== repository) {
    throw new Error("The checkout changed. Select the project again.");
  }

  const identity = checkoutIdentity(repository);
  const alias = task?.checkout_alias;

  const checkPath = () => {
    if (alias && realpathSync.native(alias.path) !== alias.target) {
      throw new Error(
        "The selected folder points to a different checkout. Restore it or start a new task.",
      );
    }
  };

  checkPath();
  const key = { owner, provider: provider.id, repository };
  const local = gate.local ? c.projects?.approvals : undefined;
  const approval = local?.get(key, identity);
  const defaults = c.settings.shared(owner);
  const settings = defaults.providers[provider.id];
  const policy = fingerprint(settings, defaults.approvals);

  const plan = task
    ? await c.workspaces.inspectWorktree(
        task,
        defaults.task.worktree_branch_prefix,
        (branch, path) => worktreeClaimed(c.store.database.orm, branch, path),
      )
    : undefined;

  const check = () => {
    checkPath();
    access.check?.();
    const latest = c.settings.shared(owner);

    if (
      checkoutIdentity(repository) !== identity ||
      policy !== fingerprint(latest.providers[provider.id], latest.approvals) ||
      local?.get(key, identity)?.version !== approval?.version
    ) {
      throw new Error(
        "The project or worker settings changed. Review this request again.",
      );
    }
  };

  const { trustVersion, ...state } = await gate.inspect({
    repository,
    settings,
    approval,
    workspace: plan?.workspace,
    commit: plan?.commit,
  });

  check();

  return {
    state,
    identity,
    key,
    policy,
    grant: access.grant,
    check,
    plan,
    trustVersion,
    approval,
  };
}

/** Background reads cannot acquire approval or acknowledge a restricted opening. */
export async function canReadProject(
  c: Control,
  provider: Provider,
  owner: string,
  repository?: string,
) {
  if (!repository) return false;
  const { state } = await inspectProject(c, provider, owner, repository);

  return !state.review;
}

/** Apply today's limits to a discovery copy, leaving any active turn untouched. */
export async function approvedTask(c: Control, task: Task) {
  const provider = c.providers.get(task.provider);
  if (!provider || task.project_review) return;

  if (!provider.projectSettings) {
    await c.projects?.resolve(task.repository);

    return { provider, task };
  }

  if (!task.project_scope) return;
  const { review, scope } = await inspectTask(c, provider, task);
  if (review) return;
  const current = { ...task, project_scope: scope };
  provider.projectSettings.apply(current, scope);

  return { provider, task: current };
}

/** Moving the settings source also invalidates any session that used it. */
export function sourceChanged(previous: ProjectScope, scope: ProjectScope) {
  return (
    scope.source !== previous.source ||
    scope.identity !== previous.identity ||
    scope.home !== previous.home
  );
}

/** Omit absent fields so the scope compares equal after a transaction reloads it from JSON. */
function taskScope(
  identity: string,
  state: ProjectInspection,
  approvalId?: string,
) {
  const { source, settings, servers, skills, home, trust, exception } = state;
  const scope: ProjectScope = { identity, source, settings, servers };
  if (skills !== undefined) scope.skills = skills;
  if (home) scope.home = home;
  if (trust !== undefined) scope.trust = trust;
  if (exception) scope.exception = exception;
  if (approvalId) scope.approval_id = approvalId;

  return scope;
}

/** Bind a proposed opening to one task. Recreating a checkout also checks the commit and filters. */
function reviewKind(
  kind: ProjectReview["kind"] | undefined,
  task: Task,
  scope: ProjectScope,
  workspace: string | undefined,
  moved: boolean,
) {
  if (kind !== "restricted" && kind !== "worktree") return kind;
  const { checkout, ...source } = scope;
  scope.opening = fingerprint(task.id, source, workspace);
  const previous = task.project_scope;

  if (
    moved ||
    previous?.opening !== scope.opening ||
    (checkout && checkout !== previous.checkout)
  ) {
    return kind;
  }

  return undefined;
}

export type TaskInspection = Awaited<ReturnType<typeof inspectTask>>;

/** Recompute the decision at each boundary. An opening is valid only on its own task. */
export async function inspectTask(c: Control, provider: Provider, task: Task) {
  const { owner, repository } = task;

  const {
    state,
    identity,
    key,
    policy,
    grant,
    check,
    plan,
    trustVersion,
    approval,
  } = await inspectProject(c, provider, owner, repository, task);

  const { workspace, commit, filter: driver } = plan ?? {};

  const scope = taskScope(identity, state, approval?.id);
  const { source, home, trust, settings, exception } = scope;
  const filter = !!driver && !settings;

  if (commit && (filter || exception)) {
    scope.checkout = fingerprint(commit, driver);
  }

  const previous = task.project_scope;

  const moved =
    !!previous?.settings && settings && sourceChanged(previous, scope);

  const protections = !!exception || moved;
  // Only a checkout risk binds a decision to one commit.
  const revision = filter || protections ? commit : undefined;

  const kind = reviewKind(
    state.review ?? (filter || protections ? "worktree" : undefined),
    task,
    scope,
    workspace,
    moved,
  );

  const review: ProjectReview | undefined = kind
    ? {
        id: randomUUID(),
        group: fingerprint(
          key,
          identity,
          grant,
          policy,
          approval?.version,
          state,
          revision,
          driver,
          protections,
          kind === "worktree" ? task.id : undefined,
        ),
        kind,
        provider: provider.id,
        repository,
        source,
        home,
        trust,
        workspace,
        revision,
        settings_off: state.settings_off,
        integrations: state.integrations,
        offer_servers: kind === "allow" && state.offer_servers,
        filter,
        protections,
      }
    : undefined;

  return { key, scope, plan, check, review, trustVersion };
}
