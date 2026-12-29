import type {
  ApprovalChange,
  ApprovalView,
} from "../../../../shared/projects/project-approval.ts";
import type { Control } from "./control.ts";
import { inspectProject } from "./project-check.ts";

/** Saved choices can be listed without touching any checkout. */
export function projectApprovals(c: Control, owner: string): ApprovalView[] {
  const approvals = c.projects?.approvals.list(owner) ?? [];
  const settings = c.settings.shared(owner).providers;

  return approvals.map((row) => {
    const gate = c.providers.get(row.provider)?.projectSettings;

    const paused = gate?.localApprovalPause
      ? gate.localApprovalPause(settings[row.provider])
      : "settings";

    return paused ? { ...row, paused } : row;
  });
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

    if (!worker?.projectSettings?.localApprovalPause) {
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

  c.projectSettingsChanged(provider, repository, owner);

  const withdrawn = servers === null ? "settings" : "servers";

  const active = servers
    ? []
    : [...c.active.values()].flatMap(({ task }) =>
        task.owner === owner &&
        task.provider === provider &&
        task.project_scope?.source === repository &&
        task.project_scope[withdrawn]
          ? [{ task_id: task.id, title: task.title, turn: task.turn }]
          : [],
      );

  return { active };
}
