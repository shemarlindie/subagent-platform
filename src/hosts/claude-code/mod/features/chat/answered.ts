import type {
  ChatAnswers,
  ChatItem,
} from "../../../../../core/shared/tasks/conversation/chat.ts";
import { replyExcerpt } from "../../../../../core/shared/tasks/conversation/reply.ts";
import { SKIPPED_ANSWER } from "../../../../../panel/features/tasks/controls/question-answers.ts";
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

/** The parent agent's answers to a request, once Chat has them. */
function parentAnswer(
  id: string,
  items: ChatItem[],
): RequestResult | undefined {
  const sent = items.find(
    (item): item is ChatAnswers =>
      item.kind === "answers" &&
      item.request_id === id &&
      item.from === "parent",
  );

  const answers = sent?.answers.filter(({ answer }) => answer.trim()) ?? [];
  const [first] = answers;
  if (!first) return undefined;
  const answer = first.answer === SKIPPED_ANSWER ? "Skipped" : first.answer;

  return {
    text:
      answers.length > 1
        ? `Parent agent answered ${answers.length} questions`
        : clip(`Parent agent answered: ${answer}`, 120),
    tone: "success",
  };
}

/** Record the visible request and show its outcome, even before a refresh. */
export function requestResult(
  local: LocalState,
  id?: string,
  items: ChatItem[] = [],
): RequestResult | undefined {
  const shown = local.get<ShownRequest>(REQUEST);

  if (id && id !== shown?.id) {
    local.hold(REQUEST, { id });

    return;
  }

  if (shown?.result) return shown.result;
  if (!shown || id) return undefined;

  return (
    parentAnswer(shown.id, items) ?? {
      text: "This request is no longer pending.",
    }
  );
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
