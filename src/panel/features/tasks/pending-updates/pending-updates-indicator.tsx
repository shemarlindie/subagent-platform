import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import { Button } from "../../../shared/components/button/button.tsx";
import { Icon } from "../../../shared/components/icons/icons.tsx";
import { TooltipWrapper } from "../../../shared/components/tooltip.tsx";
import {
  PENDING_UPDATE_FIELDS,
  pendingUpdateSummary,
} from "./pending-update-tracker.ts";

/** The count of worker updates Codex hasn't seen. It opens the dialog to send them. */
export function PendingUpdatesIndicator() {
  const controller = useController();
  const pendingState = useSnapshot(PENDING_UPDATE_FIELDS);
  const { connected, busy } = useSnapshot(["connected", "busy"]);
  const summary = pendingUpdateSummary(pendingState);
  if (!summary) return null;

  return (
    <TooltipWrapper label={summary.label}>
      <Button
        id="pending-updates"
        className="pending-updates-button"
        aria-label={summary.label}
        data-waiting={summary.waiting || undefined}
        disabled={!connected || busy}
        onClick={() => controller.open({ kind: "pending-updates" })}
      >
        <Icon name="paper-plane" size={10} />
        <span aria-hidden="true">{summary.text}</span>
      </Button>
    </TooltipWrapper>
  );
}
