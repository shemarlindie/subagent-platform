import * as z from "zod";

import { SendRejectedError } from "../tasks/conversation/send-errors.ts";
import type { TaskDeletionReport } from "../tasks/deletion-contract.ts";
import {
  deletedTaskIds,
  PartialDeletionError,
} from "../tasks/deletion-error.ts";

export type ToolFailure = {
  error: string;
  send_rejected?: true;
} & Partial<TaskDeletionReport>;

export type ToolReply = { result: unknown } | ToolFailure;

/** Keep only failure details the service can confirm. */
export function toolFailure(error: unknown): ToolFailure {
  // A Zod error's own message is JSON, so list its issues instead.
  const invalid = error instanceof z.ZodError && z.prettifyError(error);

  return {
    error: invalid || (error instanceof Error ? error.message : String(error)),
    ...(error instanceof SendRejectedError && { send_rejected: true }),
    ...(error instanceof PartialDeletionError && {
      deleted_task_ids: error.deletedTaskIds,
    }),
  };
}

/** Restore the same failure from HTTP replies and MCP error metadata. */
export function toolReplyError(
  message: string,
  metadata?: Record<string, unknown>,
) {
  if (metadata?.send_rejected === true) return new SendRejectedError(message);
  const ids = deletedTaskIds(metadata);

  return ids.length
    ? new PartialDeletionError(message, ids)
    : new Error(message);
}

/** Returns a tool's result or throws the service's error with its retry semantics. */
export function unwrapToolReply<T>(reply: ToolReply): T {
  if ("error" in reply) throw toolReplyError(reply.error, reply);

  return reply.result as T;
}
