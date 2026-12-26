import type {
  FolderDecision,
  FolderTrust,
} from "../../../src/core/shared/projects/folder-trust.ts";
import type {
  ApprovalChange,
  ApprovalView,
} from "../../../src/core/shared/projects/project-approval.ts";
import {
  projectWait,
  type GroupAnswer,
  type ProjectReview,
} from "../../../src/core/shared/projects/project-review.ts";
import type { Task } from "../../../src/core/shared/tasks/model.ts";
import {
  mobileApp,
  taskBase,
  timestamps,
  WEBSITE,
} from "./scenario-context.ts";

function waiting(
  id: string,
  title: string,
  kind: ProjectReview["kind"],
  repository: string,
): Task {
  const provider = kind === "allow" || kind === "continue" ? "claude" : "codex";

  return {
    ...taskBase,
    ...timestamps(33, 0),
    id,
    provider,
    repository,
    title,
    description: title,
    conversation_id: "project-reviews",
    provider_options:
      provider === "claude"
        ? taskBase.provider_options
        : { codex: { permission_profile: "ask", approval_decider: "user" } },
    workspace_strategy: "current_repo",
    status: "waiting",
    turn: 0,
    waiting_reason: projectWait,
    project_review: {
      id,
      group: kind,
      kind,
      provider,
      repository,
      source: repository,
      ...(provider === "claude"
        ? { offer_servers: kind === "allow", saved: kind === "continue" }
        : {
            integrations: true,
            home: "/demo/.codex",
            trust: kind === "restricted" ? "untrusted" : null,
          }),
    },
  };
}

/** A separate chat keeps decisions out of unrelated conversation fixtures. */
export const reviewTasks = [
  waiting(
    "preview-folder-trust",
    "Review the API",
    "trust",
    taskBase.repository,
  ),
  waiting(
    "preview-second-trust",
    "Check the tests",
    "trust",
    taskBase.repository,
  ),
  waiting(
    "preview-project-settings",
    "Review the sign-in page",
    "allow",
    WEBSITE,
  ),
  waiting(
    "preview-restricted",
    "Inspect the mobile layout",
    "restricted",
    mobileApp.repository,
  ),
  waiting(
    "preview-continue",
    "Inspect the deployment scripts",
    "continue",
    taskBase.repository,
  ),
];

const approvals: ApprovalView[] = [
  {
    repository: taskBase.repository,
    provider: "claude",
    version: "project",
    servers: true,
  },
  {
    repository: mobileApp.repository,
    provider: "claude",
    version: "mobile",
    servers: false,
  },
];

const trust = new Map<string, FolderDecision["choice"]>([
  [mobileApp.repository, "untrusted"],
]);

function folderTrust(repository: string): FolderTrust {
  const effective = trust.get(repository) ?? null;

  return { repository, effective, version: effective ?? "unset" };
}

/** Only fixture tasks and choices change. No worker or checkout runs. */
export function previewReview(name: string, args: Record<string, unknown>) {
  if (name === "app_read_folder_trust") {
    return folderTrust(String(args.repository));
  }

  if (name === "app_write_folder_trust") {
    const { repository, choice } = args as FolderDecision;
    trust.set(repository, choice);

    return { folder_trust: folderTrust(repository) };
  }

  if (name === "app_answer_project_review") {
    const { action, requests, servers } = args as GroupAnswer;

    for (const { task_id } of requests) {
      const task = reviewTasks.find((row) => row.id === task_id);

      if (!task?.project_review) {
        throw new Error("This request was already answered.");
      }

      delete task.project_review;
      delete task.waiting_reason;
      task.status = action === "cancel" ? "interrupted" : "queued";
      if (action === "cancel") task.project_cancelled = true;
      if (action === "trust") trust.set(task.repository, "trusted");

      if (action === "allow") {
        approvals.push({
          provider: task.provider,
          repository: task.repository,
          version: task.id,
          servers: !!servers,
        });
      }
    }

    return {};
  }

  if (name === "app_list_project_approvals") return structuredClone(approvals);

  if (name === "app_update_project_approval") {
    const { version, servers } = args as ApprovalChange;
    const index = approvals.findIndex((item) => item.version === version);
    const entry = approvals[index];
    if (!entry) throw new Error("This approval changed.");

    if (servers === null) {
      approvals.splice(index, 1);
    } else {
      entry.servers = servers;
      entry.version = crypto.randomUUID();
    }

    return {
      active:
        servers === null
          ? [{ task_id: "demo", turn: 1, title: "Review the release notes" }]
          : [],
    };
  }

  if (name === "app_stop_project_turn") return { stopped: true };

  return undefined;
}
