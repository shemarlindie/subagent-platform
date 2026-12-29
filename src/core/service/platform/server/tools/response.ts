import { z } from "zod";

import { groupAnswer } from "../../../../shared/projects/project-review.ts";
import { tool, type ToolContext } from "./definition.ts";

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

const project = groupAnswer.extend({ type: z.literal("project_review") });
const response = z.discriminatedUnion("type", [question, permission, project]);

// MCP tools need an object at the root. The union restricts each type to its own fields.
const schema = z.strictObject({
  type: z.enum(["question", "permission", "project_review"]),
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
      "Answer one live request. For question use task_id, request_id and answers keyed by question. For permission use task_id, request_id, approved and optional message. For project_review use requests (exact task_id and request_id pairs) and the offered action or cancel. Omit servers to use the pending checkbox. For project only, pass servers=false when offered. Only use standing delegation within prior consent. For a project review with decision_maker=user, use host confirmation for one exact decision. Never decide a user-only permission.",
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
