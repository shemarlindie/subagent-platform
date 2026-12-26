import type {
  GroupAnswer,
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

const choices = {
  allow: "Allow and start",
  trust: "Trust folder and start",
  restricted: "Open restricted",
  worktree: "Continue",
  continue: "Continue",
  retry: "Retry",
};

export function reviewHeading(review: ProjectReview) {
  switch (review.kind) {
    case "allow":
      return "Allow Claude project settings?";
    case "trust":
      return "Trust this folder in Codex?";
    case "restricted":
      return review.settings_off
        ? "Load project settings is off"
        : "This folder is marked untrusted";
    case "worktree":
      return "Review this checkout";
    case "continue":
      return "Project settings approved in another request";
    case "retry":
      return review.saved ? "Approval saved. Startup paused" : "Startup paused";
  }
}

/** The effective settings and any operations that can run before the first request. */
export function startReview(review: ProjectReview) {
  const { kind, integrations, settings_off, filter, protections } = review;
  const details: string[] = [];

  if (kind === "continue") {
    details.push(
      "Continue to recheck settings and start the listed work. Project settings can run code at startup.",
    );
  }

  if (kind === "allow") {
    details.push(
      "These settings can run code at startup. Approval covers future changes for your Claude workers on this service. Claude’s own trust stays separate.",
    );

    if (!review.offer_servers) {
      details.push(
        "Use MCP servers is off. Approved hooks can still run.",
        platformOnly,
      );
    }
  }

  if (kind === "trust") {
    details.push(
      "Folder settings can run code automatically. Trust covers future changes and applies to other Codex sessions using this home.",
    );
  }

  if (kind === "restricted") {
    details.push(
      settings_off
        ? "Project configuration and repository skills stay off."
        : "Project configuration, hooks, servers and command rules stay off. Repository skills remain available and can influence later actions.",
    );

    details.push(
      "This choice covers only the listed starts. Codex trust stays unchanged.",
    );
  }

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

  return {
    title: reviewHeading(review),
    paths,
    details,
    primary: choices[kind],
  };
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
  cancel: boolean,
): ReviewAnswer {
  if (cancel) return { action: "cancel" };

  return { action: review.kind, ...(review.offer_servers && { servers }) };
}

/** Bind the answer to the exact requests the card showed. */
export function groupAnswer(
  group: ReviewGroup,
  answer: ReviewAnswer,
): GroupAnswer {
  return {
    ...answer,
    requests: group.tasks.map(({ task_id, request_id }) => ({
      task_id,
      request_id,
    })),
  };
}

export const reviewCount = (count: number) =>
  `${count} project review${count === 1 ? "" : "s"}`;
