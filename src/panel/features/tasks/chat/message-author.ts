import type { ConversationMessage } from "../../../../core/shared/tasks/conversation/messages.ts";

/** Whose words a sent message has, unless they are only the user's. */
export function messageAuthor({
  from,
  original,
}: Pick<ConversationMessage, "from" | "original">) {
  const edited = original !== undefined;

  if (from === "parent") {
    return edited ? "Parent agent · Edited by you" : "Parent agent";
  }

  return edited ? "Edited by parent agent" : undefined;
}
