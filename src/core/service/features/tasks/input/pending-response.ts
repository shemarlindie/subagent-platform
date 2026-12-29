import type {
  GroupAnswer,
  ProjectReview,
} from "../../../../shared/projects/project-review.ts";
import {
  platformOnly,
  serverOffer,
  serverRisk,
  startReview,
} from "../../../../shared/projects/review-summary.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import type { Control } from "../runtime/control.ts";

function reviewEffects(review: ProjectReview, servers?: boolean) {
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

/** Report live routing without changing a task's stored decision maker. */
export function pendingResponse(c: Control, task: Task) {
  const { project_review: review, pending_input: input } = task;

  if (review) {
    const delegated = c.reviews.parentDecides(task);

    const decision = delegated
      ? "Within prior user consent, call respond directly. Otherwise ask the user."
      : "For one exact decision, call respond to request user confirmation in the host or open Needs you.";

    const servers = review.offer_servers
      ? "Project MCP servers are optional and controlled together. Approval preserves the current selection. Use servers=false only if the user explicitly opts out."
      : "Omit servers for this review.";

    return {
      project_review: review,
      pending_response: {
        type: "project_review",
        task_id: task.id,
        request_id: review.id,
        decision_maker: delegated ? "parent_agent" : "user",
        actions: [review.kind, "cancel"],
        effects: reviewEffects(review, !review.servers_off),
        next_step: decision + " " + servers,
      },
    };
  }

  if (!input) return {};
  const parent = c.parentMayAnswer(task);

  return {
    pending_response: {
      type: input.kind,
      task_id: task.id,
      request_id: input.id,
      decision_maker: parent ? "parent_agent" : "user",
      actions: input.kind === "question" ? ["answer"] : ["approve", "deny"],
      next_step: parent ? "Use respond." : "Use the panel.",
    },
  };
}
