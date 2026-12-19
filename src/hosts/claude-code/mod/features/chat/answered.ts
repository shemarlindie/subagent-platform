import { replyExcerpt } from "../../../../../core/shared/tasks/conversation/reply.ts";
import {
  permissionAction,
  type PermissionAction,
} from "../../../../../panel/features/tasks/list/attention-line.ts";
import type { Task } from "../../../../../panel/features/tasks/types.ts";
import type { LocalState } from "../../runtime/local-state.ts";
import { clip } from "../../ui/text.ts";

/** The request last shown on this desk, until another arrives or the user leaves. */
const REQUEST = "preview:request";

type RequestResult = PermissionAction & { tone?: "success" | "error" };

type ShownRequest = { id: string; result?: RequestResult };

/** Record the visible request and show its outcome, even before a refresh. */
export function requestResult(
  local: LocalState,
  id?: string,
): RequestResult | undefined {
  const shown = local.get<ShownRequest>(REQUEST);

  if (id && id !== shown?.id) {
    local.hold(REQUEST, { id });

    return;
  }

  if (shown?.result) return shown.result;

  return shown && !id
    ? { text: "This request is no longer pending." }
    : undefined;
}

/** Ignore a late confirmation if the user has moved to another request or task. */
export function holdAnswer(
  local: LocalState,
  request: NonNullable<Task["pending_input"]>,
  result: "Approved" | "Denied" | "Answers sent",
) {
  const shown = local.get<ShownRequest>(REQUEST);
  if (shown?.id !== request.id) return;

  const { text, target }: PermissionAction =
    result === "Answers sent"
      ? { text: result }
      : permissionAction(request, result);

  local.hold(REQUEST, {
    id: request.id,
    result: {
      text: clip(text, 120),
      target: target && replyExcerpt(target),
      tone: result === "Denied" ? "error" : "success",
    },
  } satisfies ShownRequest);
}
