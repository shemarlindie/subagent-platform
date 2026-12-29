import type { ApprovalView } from "../../../core/shared/projects/project-approval.ts";
import { serverRisk } from "../../../core/shared/projects/review-summary.ts";
import type { Snapshot, Task } from "../../app/state/types.ts";
import {
  canManageFolderTrust,
  projectDisplayName,
  projectScopeName,
} from "./selectors.ts";

export const approvalsTitle = "Claude project approvals";
export const approvalTitle = "Claude project approval";
export const folderTrustTitle = "Codex folder trust";

const settings = {
  claude: {
    provider: "claude",
    label: approvalsTitle,
    help: "Manage MCP servers or revoke approval.",
    empty: "No approved checkouts.",
  },
  codex: {
    provider: "codex",
    label: folderTrustTitle,
    help: "Check or change trust for a folder.",
    empty: "No registered folders.",
  },
} as const;

export type ProjectSetting = (typeof settings)[keyof typeof settings];

export function projectSetting(provider: string) {
  return provider === "claude" || provider === "codex"
    ? settings[provider]
    : undefined;
}

export type CheckoutList =
  { provider: "codex" } | { provider: "claude"; approvals?: ApprovalView[] };

export interface Checkout {
  name: string;
  repository: string;
  status?: string;
}

/** Codex edits registered folders. Claude can also have approvals for linked checkouts. */
export function checkoutList(
  { projects, projectsLoaded }: Pick<Snapshot, "projects" | "projectsLoaded">,
  source: CheckoutList,
) {
  const { label, empty } = settings[source.provider];
  let items: Checkout[] | undefined;

  if (source.provider === "claude") {
    items = source.approvals?.map((item) => ({
      name: projectScopeName(item.repository, projects),
      repository: item.repository,
      status: serverStatus(item),
    }));
  } else if (projectsLoaded) {
    items = projects.filter(canManageFolderTrust).map((row) => ({
      name: projectDisplayName(row),
      repository: row.repository,
    }));
  }

  return { label, empty, items };
}

export const serverSetting = "Allow project MCP servers";
export const revokeSetting = "Revoke approval";

export const linkedApprovalHelp =
  "For a linked worktree, check the main checkout’s approval.";

export const revokeHelp =
  "This removes settings and MCP access for all checkouts using this approval. A worktree can still inherit access from its main checkout.";

export const stopHelp =
  "These turns can still use their previous access. Stopping them cannot undo completed actions.";

export function serverStatus({
  paused,
  servers,
}: Pick<ApprovalView, "servers" | "paused">) {
  if (paused === "settings") return "Claude Code settings paused";
  if (paused === "servers") return "MCP servers paused";

  return servers ? "Project MCP servers allowed" : "Platform MCP tools only";
}

export function serverHelp(paused?: ApprovalView["paused"]) {
  if (paused === "settings") {
    return "Use Claude Code settings is off. User, project and local settings are paused. Your saved server choice stays in place.";
  }

  if (paused === "servers") {
    return "Use MCP servers is off. Your saved choice is paused. Approved hooks can still run.";
  }

  return `${serverRisk} Turning this off leaves only platform MCP tools. Approved settings and hooks stay on.`;
}

/** Separate the last turn's scope from the controls that apply to future turns. */
export function settingsSource(task: Task) {
  const review = task.project_review;

  if (review) {
    return {
      value: review.source,
      note: review.kind === "retry" ? "Startup paused" : "Awaiting review",
    };
  }

  const scope = task.project_scope;
  if (!scope) return;

  const usage = task.turn ? [`Turn ${task.turn}`] : [];

  if (!scope.settings) usage.push("Project settings off");

  if (task.provider === "codex") {
    if (scope.settings) usage.push("Trusted");
    else if (scope.skills) usage.push("Repository skills available");
    usage.push(scope.servers ? "Integrations on" : "Integrations off");
  } else {
    usage.push(serverStatus(scope));
  }

  return { value: scope.source, note: usage.join(" · ") };
}
