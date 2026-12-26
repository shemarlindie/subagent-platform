import type {
  ApprovalChange,
  ApprovalView,
} from "../../../../shared/projects/project-approval.ts";
import type { Control } from "./control.ts";
import { inspectProject } from "./project-check.ts";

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

  const withdrawn = servers === null ? "settings" : "servers";

  const active = servers
    ? []
    : [...c.active.values()].flatMap(({ task }) =>
        task.owner === owner &&
        task.provider === provider &&
        task.repository === repository &&
        task.project_scope?.[withdrawn]
          ? [{ task_id: task.id, title: task.title, turn: task.turn }]
          : [],
      );

  return { active };
}
