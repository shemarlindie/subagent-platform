import { z } from "zod";

import { groupAnswer } from "../../../../shared/projects/project-review.ts";
import { projectManager } from "../../../features/projects/projects.ts";
import { tool, type ToolContext } from "./definition.ts";
import { reviewedDeletion } from "./task-lifecycle-tools.ts";

const pair = groupAnswer.shape.requests.element;

const question = pair.extend({
  type: z.literal("question"),
  answers: z.record(z.string(), z.string()),
});

const permission = pair.extend({
  type: z.literal("permission"),
  approved: z.boolean(),
  message: z.string().max(20000).optional(),
});

const accessAnswer = z.strictObject({
  type: z.literal("project_access"),
  request_id: pair.shape.request_id,
  approved: z.boolean(),
});

/** Only project decisions and deletions can be forwarded through a host confirmation. */
export const confirmationRequired = z.object({
  confirmation_required: z.object({
    message: z.string(),
    answer: z.union([accessAnswer, groupAnswer, reviewedDeletion]),
  }),
  next_step: z.string(),
});

const project = groupAnswer.extend({ type: z.literal("project_review") });

const response = z.discriminatedUnion("type", [
  question,
  permission,
  project,
  accessAnswer,
]);

// MCP tools need an object at the root. The union restricts each type to its own fields.
const schema = z.strictObject({
  type: z.enum(["question", "permission", "project_review", "project_access"]),
  ...pair.partial().shape,
  answers: question.shape.answers.optional(),
  approved: permission.shape.approved.optional(),
  message: permission.shape.message,
  ...groupAnswer.partial().shape,
});

export function responseTool(context: ToolContext) {
  const { c, owner, authority } = context;

  return tool({
    description:
      "Answer a pending request. For project_access, send {type, request_id, approved}. For project_review, send {type, action, requests: [{task_id, request_id}]}. Use the offered action or cancel. Follow pending_response.next_step for consent and server choices. For question, send {type, task_id, request_id, answers} with answers keyed by question. For permission with decision_maker=parent_agent, send {type, task_id, request_id, approved} and optional message.",
    schema,
    run: (raw) => {
      const a = response.parse(raw);

      if (a.type === "project_access") {
        return projectManager(c).requests.answer(
          owner,
          context.host.id,
          authority,
          a,
        );
      }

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
