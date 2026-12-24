import type { Snapshot, Task } from "../../../../app/state/types.ts";
import { projectRemoved } from "../../../projects/selectors.ts";
import {
  composerMode,
  type ComposerMode,
  type SpentBudget,
} from "../chat-model.ts";

const QUEUE_KEY = /Mac|iPhone|iPad/.test(navigator.userAgent)
  ? "⌘ + Enter"
  : "Ctrl + Enter";

const HINTS = {
  idle: "Enter to send · Shift + Enter for a new line",
  busy: `Enter to steer · ${QUEUE_KEY} to queue`,
  input: "Answer the question above, or Enter to queue",
};

/** The hint under the composer, and the send button's labels, for its mode. */
export function composerLabels(mode: ComposerMode, task?: Task) {
  if (mode === "busy" && task?.reply && task.reply.turn === task.turn) {
    return {
      hint: HINTS.idle,
      sendTooltip: "Send a follow-up (Enter)",
      continueLabel: "Send",
    };
  }

  const permission = task?.pending_input?.kind === "permission";

  const inputHint = permission ? "Enter to queue" : HINTS.input;

  return {
    hint: mode === "input" ? inputHint : HINTS[mode],
    sendTooltip:
      mode === "busy" ? "Send into the current turn (Enter)" : "Send (Enter)",
    continueLabel: mode === "busy" ? "Steer" : "Send",
  };
}

const SEND_BLOCKS = {
  missing: {
    hint: "Restore the missing checkout to send messages.",
    expandLabel: "Show composer (checkout missing)",
  },
  removed: {
    hint: "Add the project again to send messages.",
    expandLabel: "Show composer (project removed)",
  },
};

/** Why the task's folder can't take a message now. A running turn still can after its project is removed. */
export function sendBlock(state: Snapshot, task: Task) {
  if (state.chat?.task === task.id && state.chat.missing) {
    return SEND_BLOCKS.missing;
  }

  return composerMode(task) === "idle" && projectRemoved(state, task)
    ? SEND_BLOCKS.removed
    : undefined;
}

/** The label on the button that reopens a collapsed composer. */
export function expandLabel(
  spent: SpentBudget | undefined,
  hasMessage: boolean,
) {
  if (spent) return "Show composer (limit reached)";

  return hasMessage ? "Show composer (draft)" : "Show composer";
}
