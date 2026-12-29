import { z } from "zod";

import { groupAnswer } from "../../../../shared/projects/project-review.ts";
import { reviewEffects } from "../../../../shared/projects/review-summary.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import type { Control } from "../../../features/tasks/runtime/control.ts";
import { taskId, tool, type ToolContext } from "./definition.ts";

const pair = taskId.extend({ request_id: z.string().min(1) });

const question = pair.extend({
  type: z.literal("question"),
  answers: z.record(z.string(), z.string()),
});

const permission = pair.extend({
  type: z.literal("permission"),
  approved: z.boolean(),
  message: z.string().max(20000).optional(),
});

const project = groupAnswer.extend({ type: z.literal("project_review") });
const response = z.discriminatedUnion("type", [question, permission, project]);

// MCP tools need an object at the root. Each branch below accepts only its own fields.
const schema = z.strictObject({
  type: z.enum(["question", "permission", "project_review"]),
  ...pair.partial().shape,
  answers: question.shape.answers.optional(),
  approved: permission.shape.approved.optional(),
  message: permission.shape.message,
  ...groupAnswer.partial().shape,
});

/** Report live routing without changing a task's stored decision maker. */
export function waiting(c: Control, task: Task) {
  const { project_review: review, pending_input: input } = task;

  if (review) {
    const delegated = c.reviews.parentDecides(task);

    return {
      project_review: review,
      pending_response: {
        type: "project_review",
        task_id: task.id,
        request_id: review.id,
        decision_maker: delegated ? "parent_agent" : "user",
        actions: [review.kind, "cancel"],
        effects: reviewEffects(review, !review.servers_off),
        next_step: delegated
          ? "Use respond only within prior consent. Otherwise ask the user."
          : "Ask the user. For one exact decision use respond with host confirmation, or open Needs you.",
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

export function responseTool(context: ToolContext) {
  const { c, owner, authority } = context;

  return tool({
    description:
      "Answer one live request. For question use task_id, request_id and answers keyed by question. For permission use task_id, request_id, approved and optional message. For project_review use requests (exact task_id and request_id pairs) and the offered action or cancel. Omit servers to use the pending checkbox. For project only, pass servers=false when offered. Only use standing delegation within prior consent. With User selected, ask for one exact decision and use host confirmation. Never decide a user-only permission.",
    schema,
    run: (raw) => {
      const a = response.parse(raw);

      if (a.type === "project_review") {
        const { type, ...answer } = a;

        return c.reviews.answer(owner, answer, authority);
      }

      const task = c.store.get(a.task_id, owner);

      if (task.pending_input?.kind !== a.type) {
        throw new Error(
          task.project_review
            ? "Waiting for project approval."
            : "Input request is stale or the type does not match.",
        );
      }

      if (a.type === "question") {
        return c.input(
          owner,
          a.task_id,
          a.request_id,
          true,
          { ...task.pending_input.input, answers: a.answers },
          undefined,
          authority,
        );
      }

      return c.input(
        owner,
        a.task_id,
        a.request_id,
        a.approved,
        undefined,
        a.message,
        authority,
      );
    },
  });
}
