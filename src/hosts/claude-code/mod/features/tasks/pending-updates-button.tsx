import { pendingUpdateSummary } from "../../../../../panel/features/tasks/pending-updates/pending-update-tracker.ts";
import { IconAction } from "../../ui/action.tsx";
import { view } from "../../ui/view.ts";

/**
 * The count of worker updates Claude hasn't seen, which opens them. As in the
 * Codex panel, it turns amber while a worker waits on an answer.
 */
export function PendingUpdatesButton() {
  const { controller, state } = view();
  const summary = pendingUpdateSummary(state);
  if (!summary) return null;

  return (
    <IconAction
      id="pending-updates"
      icon="send"
      text={summary.text}
      label={summary.label}
      warning={summary.waiting}
      disabled={!state.connected || state.busy}
      onPress={() => controller.open({ kind: "pending-updates" })}
    />
  );
}
