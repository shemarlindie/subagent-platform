import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";

import type { ApprovalChange } from "../../../../shared/projects/project-approval.ts";
import type {
  ProjectReview,
  ProjectScope,
} from "../../../../shared/projects/project-review.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { checkoutIdentity } from "../../projects/approvals.ts";
import type { Provider } from "../../providers/types.ts";
import { worktreeClaimed } from "../storage/task-rows.ts";
import type { Control } from "./control.ts";

type Context = Pick<Control, "projects" | "settings" | "store" | "workspaces">;

export function fingerprint(...fields: unknown[]) {
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

/** Check the actual worker and checkout without consulting a provider's credentials. */
async function inspect(
  c: Context,
  provider: Provider,
  owner: string,
  repository: string,
  task?: Task,
) {
  const gate = provider.projectSettings;

  if (!gate) {
    throw new Error("Project settings are unavailable for this worker.");
  }

  const access = await (c.projects ?? c.workspaces).access(repository);

  if (access.repository !== repository) {
    throw new Error("The checkout changed. Select the project again.");
  }

  const identity = checkoutIdentity(repository);
  const alias = task?.pending_start?.alias ?? task?.project_scope?.alias;

  const checkPath = () => {
    if (alias && realpathSync(alias) !== repository) {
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
    if ("check" in access && typeof access.check === "function") access.check();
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

  const state = await gate.inspect({
    repository,
    settings,
    approval,
    workspace: plan?.workspace,
    commit: plan?.commit,
  });

  check();
  const grant = "grant" in access ? access.grant : undefined;

  return { state, identity, key, policy, grant, check, plan, alias };
}

/** Background reads cannot acquire approval or acknowledge a restricted opening. */
export async function canReadProject(
  c: Context,
  provider: Provider,
  owner: string,
  repository?: string,
  task?: Task,
) {
  if (!provider.projectSettings) return true;
  if (!repository || task?.project_review) return false;

  if (task) {
    const { review, scope } = await inspectTask(c, provider, task);
    if (review || !task.project_scope) return false;
    provider.projectSettings.apply(task, scope);

    return true;
  }

  const { state } = await inspect(c, provider, owner, repository);

  return state.settings && !state.review;
}

function sourceChanged(
  previous: ProjectScope | undefined,
  {
    settings,
    source,
    home,
  }: Pick<ProjectScope, "source" | "settings" | "home">,
  identity: string,
) {
  return (
    !!previous &&
    previous.settings &&
    settings &&
    (source !== previous.source ||
      identity !== previous.identity ||
      home !== previous.home)
  );
}

/** A decision to open this task can cover later turns in the same scope. */
function needsReview(
  kind: ProjectReview["kind"],
  previous: ProjectScope | undefined,
  opening: string,
  checkout: string | undefined,
  changedSource: boolean,
) {
  if (kind === "allow" || kind === "trust") return true;

  return (
    changedSource ||
    opening !== previous?.opening ||
    (!!checkout && checkout !== previous.checkout)
  );
}

/** Recompute the decision at each boundary. An opening is valid only on its own task. */
export async function inspectTask(c: Context, provider: Provider, task: Task) {
  const { owner, repository } = task;

  const { state, identity, key, policy, grant, check, plan, alias } =
    await inspect(c, provider, owner, repository, task);

  const { workspace, commit, filter: driver } = plan ?? {};

  const { source, home, trust, settings, servers, skills, exception, version } =
    state;

  const filter = !!driver && !settings;
  const previous = task.project_scope;

  const changedSource =
    sourceChanged(previous, state, identity) ||
    !!(commit && previous?.commit && commit !== previous.commit);

  const protections = !!exception || changedSource;
  const kind = state.review ?? (filter || protections ? "worktree" : undefined);

  const group = fingerprint(
    key,
    identity,
    grant,
    policy,
    state,
    commit,
    driver,
    protections,
    kind === "worktree" ? task.id : undefined,
  );

  const scope: ProjectScope = {
    identity,
    alias,
    commit: commit ?? previous?.commit,
    checkout: filter ? fingerprint(commit, driver) : undefined,
    source,
    settings,
    servers,
    skills,
    home,
    trust,
    exception,
    version,
  };

  // A native configuration version is needed for writes. Unrelated edits in the same home
  // need not interrupt a previously reviewed restricted session.
  const opening = fingerprint(
    task.id,
    key,
    identity,
    source,
    home,
    trust,
    settings,
    servers,
    skills,
    exception,
    workspace,
  );

  const needsDecision =
    kind && needsReview(kind, previous, opening, scope.checkout, changedSource);

  if (kind && !needsDecision) scope.opening = opening;

  const review: ProjectReview | undefined = needsDecision
    ? {
        id: randomUUID(),
        group,
        kind,
        provider: provider.id,
        repository,
        source,
        home,
        trust,
        workspace,
        revision: commit,
        settings_off: state.settings_off,
        integrations: state.integrations,
        offer_servers: kind === "allow" && state.offer_servers,
        filter,
        protections,
      }
    : undefined;

  return { key, scope, plan, check, review, opening };
}

/** Change one already approved checkout. Revocation also works when its path is unavailable. */
export async function changeProjectApproval(
  c: Control,
  owner: string,
  change: ApprovalChange,
) {
  const { provider, repository, version, servers } = change;
  const key = { owner, provider, repository };
  const worker = c.providers.get(provider);
  const approvals = c.projects?.approvals;

  if (!approvals || !worker?.projectSettings?.local) {
    throw new Error("This worker does not use local project approvals.");
  }

  const current =
    servers === null ? undefined : await inspect(c, worker, owner, repository);

  if (current && !current.state.offer_servers) {
    throw new Error(
      "Enable project settings and MCP servers before changing this choice.",
    );
  }

  c.store.transaction(() => {
    current?.check();
    approvals.change(key, version, servers);
  });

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
