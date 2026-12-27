import type {
  ProjectReview,
  ReviewAnswer,
  ReviewGroup,
} from "../../../core/shared/projects/project-review.ts";
import type { Task } from "../../app/state/types.ts";

export const serverOffer = "Also allow current and future project MCP servers";

export const serverRisk =
  "New servers and changed commands can run automatically.";

export const platformOnly =
  "Only the platform’s MCP tools stay available. Personal, plugin and cloud MCP servers stay off too.";

/** Keep the action, heading, and scope of consent together for both hosts. */
export function reviewDecision({
  kind,
  settings_off,
  offer_servers,
  saved,
}: ProjectReview) {
  switch (kind) {
    case "allow":
      return {
        title: "Allow Claude project settings?",
        primary: "Allow and start",
        details: [
          "These settings can run code at startup. Approval covers future changes for your Claude workers on this service. Claude’s own trust stays separate.",
          ...(!offer_servers
            ? [
                "Use MCP servers is off. Approved hooks can still run.",
                platformOnly,
              ]
            : []),
        ],
      };
    case "trust":
      return {
        title: "Trust this folder in Codex?",
        primary: "Trust folder and start",
        details: [
          "Folder settings can run code automatically. Trust covers future changes and applies to other Codex sessions using this home.",
        ],
      };
    case "restricted":
      return {
        title: settings_off
          ? "Load project settings is off"
          : "This folder is marked untrusted",
        primary: "Open restricted",
        details: [
          settings_off
            ? "Project configuration and repository skills stay off."
            : "Project configuration, hooks, servers and command rules stay off. Repository skills remain available and can influence later actions.",
          "This choice covers only the listed starts. Codex trust stays unchanged.",
        ],
      };
    case "worktree":
      return {
        title: "Review this checkout",
        primary: "Continue",
        details: [],
      };
    case "continue":
      return {
        title: "Project settings approved in another request",
        primary: "Continue",
        details: [
          "Continue to recheck settings and start the listed work. Project settings can run code at startup.",
        ],
      };
    case "retry":
      return {
        title: saved ? "Approval saved. Startup paused" : "Startup paused",
        primary: "Retry",
        details: [],
      };
  }
}

export function startReview(review: ProjectReview) {
  const { kind, integrations, settings_off, filter, protections } = review;
  const { title, primary, details } = reviewDecision(review);

  if (integrations !== undefined) {
    details.push(
      integrations
        ? "Personal hooks and MCP servers can run files here before the first model request."
        : "Use integrations is off. Protective hooks may be disabled.",
    );
  }

  if (filter) {
    details.push(
      "Git can run a configured checkout filter before the worker starts.",
    );
  }

  if (protections) {
    details.push(
      "The settings source or revision changed, or the worktree has different rules. Protections from the other checkout may be missing.",
    );
  }

  if (kind === "worktree") {
    if (settings_off) {
      details.push(
        review.provider === "codex"
          ? "Load project settings is off. Repository skills stay off too."
          : "Use Claude Code settings is off. Your permission rules and hooks may be missing.",
      );
    }

    details.push(
      "Continue only for this task. This does not grant trust to the worktree.",
    );
  }

  const paths: [string, string][] = [];

  if (review.source !== review.repository) {
    paths.push(["Settings source", review.source]);
  }

  if (review.home) paths.push(["Codex home", review.home]);
  if (review.revision) paths.push(["Revision", review.revision]);

  return { title, primary, paths, details };
}

export function reviewServers(group: ReviewGroup, optOuts?: string[]) {
  return !group.tasks.some(({ task_id }) => optOuts?.includes(task_id));
}

/** Project filters do not change which starts a group covers. */
export function taskReview(groups: ReviewGroup[] | undefined, task: Task) {
  const request = task.project_review;
  if (!request) return;

  return groups?.find((group) =>
    group.tasks.some(
      (row) => row.task_id === task.id && row.request_id === request.id,
    ),
  );
}

export function reviewAnswer(
  review: ProjectReview,
  servers: boolean,
): ReviewAnswer {
  return { action: review.kind, ...(review.offer_servers && { servers }) };
}

export const reviewCount = (count: number) =>
  `${count} project review${count === 1 ? "" : "s"}`;
