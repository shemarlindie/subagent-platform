import type { ApprovalView } from "../../../core/shared/projects/project-approval.ts";
import type { Task } from "../../app/state/types.ts";
import { platformOnly, serverRisk } from "./start-review.ts";

export const approvalsTitle = "Project approvals";
export const approvalsHint = "Settings and MCP servers by checkout.";
export const serverSetting = "Allow project MCP servers";
export const revokeSetting = "Revoke project settings";

export const revokeHelp =
  "This removes settings and MCP access for this checkout across chats on this service. The next task that needs these settings will ask again. Platform access and Claude’s workspace trust stay the same.";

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

export function serverHelp({ paused }: ApprovalView, checked: boolean) {
  if (paused === "settings") {
    return "Use Claude Code settings is off. User, project and local settings are paused. Your saved server choice stays in place.";
  }

  if (paused === "servers") {
    return "Use MCP servers is off. Your saved choice is paused. Approved hooks can still run.";
  }

  return checked
    ? `Approved settings and hooks stay on. ${serverRisk} Your personal, plugin and cloud servers stay available.`
    : `Approved settings and hooks stay on. ${platformOnly}`;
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

  const usage = [`Turn ${task.turn}`];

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
