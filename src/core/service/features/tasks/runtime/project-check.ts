import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

import type {
  ProjectReview,
  ProjectScope,
} from "../../../../shared/projects/project-review.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { checkoutIdentity } from "../../projects/approvals.ts";
import type { ProjectInspection } from "../../providers/project-settings.ts";
import type { Provider } from "../../providers/types.ts";
import type { Control } from "./control.ts";
import type { ProjectAccess } from "./project-guard.ts";
import { planWorkspace } from "./task-worktree.ts";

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
  const projects = gate.localApprovalPause ? c.projects : undefined;

  const main =
    projects &&
    (access.inheritedFrom ?? (await c.workspaces.approvedMain(repository)));

  const revision = main && projects.assertRegisteredRepository(main);
  const mainIdentity = main ? checkoutIdentity(main) : identity;
  const alias = task?.checkout_alias;

  const checkPath = () => {
    if (alias && realpathSync.native(alias.path) !== alias.target) {
      throw new Error(
        "The selected folder points to a different checkout. Restore it or start a new task.",
      );
    }
  };

  checkPath();
  const key = { owner, provider: provider.id, repository: main ?? repository };
  const local = projects?.approvals;

  // A worktree's own approval takes precedence and never covers its siblings.
  const readApproval = () =>
    (main ? local?.get({ ...key, repository }, identity) : undefined) ??
    local?.get(key, mainIdentity);

  const approval = readApproval();
  const defaults = c.settings.shared(owner);
  const settings = defaults.providers[provider.id];
  const policy = fingerprint(settings, defaults.approvals);

  const plan =
    task?.workspace_strategy === "worktree"
      ? await planWorkspace(c, task)
      : undefined;

  const check = () => {
    checkPath();
    access.check?.();
    const latest = c.settings.shared(owner);

    if (
      checkoutIdentity(repository) !== identity ||
      (main &&
        (projects.assertRegisteredRepository(main) !== revision ||
          checkoutIdentity(main) !== mainIdentity)) ||
      policy !== fingerprint(latest.providers[provider.id], latest.approvals) ||
      readApproval()?.version !== approval?.version
    ) {
      throw new Error(
        "The project or worker settings changed. Review this request again.",
      );
    }
  };

  const { trustVersion, ...state } = await gate.inspect({
    repository,
    main,
    settings,
    approval,
    workspace: plan?.workspace,
    commit: plan?.commit,
  });

  check();

  return {
    state,
    mainIdentity,
    identity,
    key,
    policy,
    grant: main
      ? fingerprint(access.grant, revision, mainIdentity)
      : access.grant,
    check,
    plan,
    trustVersion,
    approval,
  };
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

/** Local approval can move between checkouts without changing the settings files. */
export function sourceChanged(
  provider: Provider,
  previous: ProjectScope,
  scope: ProjectScope,
) {
  return (
    (!provider.projectSettings?.localApprovalPause &&
      scope.source !== previous.source) ||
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

/** Discovery and execution must use the same approved provider layers. */
export function discoverySettings(
  c: Control,
  provider: Provider,
  owner: string,
  scope?: ProjectScope,
) {
  const defaults = c.settings.shared(owner);

  return (
    (scope && provider.projectSettings?.discovery?.(defaults, scope)) ??
    defaults
  );
}

/** Inspection follows the pending choice. The last applied scope still owns the session. */
export function reviewedScope(task: Task) {
  return task.pending_opening ?? task.project_scope;
}

/** An opening applies only to this task and to the Git inputs used to build a missing checkout. */
function reviewKind(
  kind: ProjectReview["kind"] | undefined,
  task: Task,
  scope: ProjectScope,
  workspace?: string,
) {
  if (kind !== "restricted" && kind !== "worktree") return kind;
  const { checkout, ...source } = scope;
  scope.opening = fingerprint(task.id, source, workspace);
  const previous = reviewedScope(task);

  if (
    previous?.opening === scope.opening &&
    (!checkout || checkout === previous.checkout)
  ) {
    return;
  }

  return kind;
}

export type TaskInspection = Awaited<ReturnType<typeof inspectTask>>;

/** Recheck the worker, checkout and settings before each startup step. */
export async function inspectTask(c: Control, provider: Provider, task: Task) {
  const { owner, repository } = task;
  const project = await inspectProject(c, provider, owner, repository, task);
  const { identity, key, state, plan, approval, check, trustVersion } = project;
  const { workspace, commit, filter: driver } = plan ?? {};
  const scope = taskScope(identity, state, approval?.id);
  const { source, home, trust, settings, exception } = scope;
  const previous = reviewedScope(task);
  const filter = !!driver && !settings;

  const moved =
    !!previous?.settings &&
    settings &&
    sourceChanged(provider, previous, scope);

  const protections = !!exception || moved;
  const checkoutRisk = filter || protections;
  const revision = checkoutRisk ? commit : undefined;

  if (commit && (filter || exception)) {
    scope.checkout = fingerprint(commit, driver);
  }

  const kind = reviewKind(
    state.review ?? (checkoutRisk ? "worktree" : undefined),
    task,
    scope,
    workspace,
  );

  const review: ProjectReview | undefined = kind
    ? {
        id: randomUUID(),
        group: fingerprint(
          key,
          identity,
          project.grant,
          project.policy,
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

  return {
    key,
    mainIdentity: project.mainIdentity,
    scope,
    plan,
    check,
    review,
    trustVersion,
  };
}

/** Sign-in can outlast the approval it started with. A new review takes precedence. */
export async function recheckStart(
  c: Control,
  provider: Provider,
  task: Task,
  before: TaskInspection,
) {
  const current = await inspectTask(c, provider, task);

  if (
    !current.review &&
    (current.plan?.workspace !== before.plan?.workspace ||
      !isDeepStrictEqual(current.scope, before.scope))
  ) {
    throw new Error(
      "The settings source or revision changed during startup. Retry this request.",
    );
  }

  return current;
}
