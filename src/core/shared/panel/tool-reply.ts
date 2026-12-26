import { ProjectReviewError } from "../projects/project-review.ts";
import { SendRejectedError } from "../tasks/conversation/send-errors.ts";

/** Keep programmatic recovery hints on both HTTP and MCP errors. */
export function toolFailure(error: unknown): ToolFailure {
  return {
    error: error instanceof Error ? error.message : String(error),
    ...(error instanceof SendRejectedError && { send_rejected: true }),
    ...(error instanceof ProjectReviewError && {
      review_project: error.repository,
    }),
  };
}

/** Decode the same recovery hints from HTTP errors and MCP metadata. */
export function toolReplyError(
  message: string,
  hints?: Record<string, unknown>,
) {
  if (hints?.send_rejected === true) return new SendRejectedError(message);

  if (typeof hints?.review_project === "string") {
    return new ProjectReviewError(hints.review_project, message);
  }

  return new Error(message);
}

export type ToolFailure = {
  error: string;
  send_rejected?: true;
  review_project?: string;
};

/** A service tool reply. Only confirmed send rejections carry a retry marker. */
export type ToolReply = { result: unknown } | ToolFailure;

/** Returns a tool's result or throws the service's error with its retry semantics. */
export function unwrapToolReply<T>(reply: ToolReply): T {
  if ("error" in reply) throw toolReplyError(reply.error, reply);

  return reply.result as T;
}
