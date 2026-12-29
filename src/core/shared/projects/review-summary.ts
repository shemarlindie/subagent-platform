import type { GroupAnswer, ProjectReview } from "./project-review.ts";

export const serverOffer = "Also allow current and future project MCP servers";

export const serverRisk =
  "New servers and changed commands can run automatically.";

export const platformOnly =
  "Only the platform’s MCP tools will be available. Personal, plugin and cloud MCP servers stay off.";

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

/** Use the same choices and warnings the user sees in the panel. */
export function reviewEffects(review: ProjectReview, servers?: boolean) {
  const { title, details, paths } = startReview(review);
  if (review.error) details.push(JSON.stringify(review.error));

  for (const [label, value] of paths) {
    details.push(label + ": " + JSON.stringify(value));
  }

  if (review.offer_servers) {
    details.push(servers ? serverOffer + ". " + serverRisk : platformOnly);
  }

  return [title, ...details].join("\n");
}

/** Bind the host prompt to the exact decision the service will accept. */
export function reviewConfirmation(
  review: ProjectReview,
  title: string,
  answer: GroupAnswer,
) {
  const message = [
    answer.action === "cancel"
      ? "Cancel this start?"
      : reviewEffects(review, answer.servers),
    "Worker: " + review.provider,
    "Repository: " + JSON.stringify(review.repository),
    ...(review.workspace && review.workspace !== review.repository
      ? ["Checkout: " + JSON.stringify(review.workspace)]
      : []),
    "Task: " + answer.requests[0]?.task_id + " (" + JSON.stringify(title) + ")",
    "Request: " + review.id,
    "Action: " + answer.action,
  ].join("\n");

  return {
    confirmation_required: { message, answer },
    next_step:
      "Confirm this exact decision in the host or use Needs you. The task is still waiting.",
  };
}
