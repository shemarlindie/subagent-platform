import type { Task } from "../../../app/state/types.ts";
import { Presence } from "../../../shared/components/motion/presence.tsx";
import { TooltipWrapper } from "../../../shared/components/tooltip.tsx";
import { FILTER_LABELS, groupSignals } from "./selectors.ts";
import { TaskStatusIcon } from "./task-status-icon.tsx";

type GroupSignalsProps = {
  /** The tasks a collapsed group or "Show more" hides. */
  tasks: Task[];
  /**
   * Names each dot's filter on hover. A collapsed header's dots hide on hover,
   * where the project menu takes their place, so only "Show more" names them.
   */
  tooltips?: boolean;
};

type SignalProps = {
  show: boolean;
  label: string;
  tooltip?: boolean;
  tone: "unread" | "attention" | "working";
};

/** Joins states as "a, b and c". */
const listed = (states: string[]) =>
  states.length > 1
    ? `${states.slice(0, -1).join(", ")} and ${states.at(-1)}`
    : (states[0] ?? "");

// The phrase after the dots speaks for them, so screen readers skip each dot.
function Signal({ show, label, tooltip, tone }: SignalProps) {
  const dot = <TaskStatusIcon tone={tone} />;

  return (
    <Presence show={show} as="span" variant="fold">
      {tooltip ? (
        <TooltipWrapper label={label}>
          <span className="group-signal" aria-hidden="true">
            {dot}
          </span>
        </TooltipWrapper>
      ) : (
        dot
      )}
    </Presence>
  );
}

/**
 * Flags hidden tasks that have something unread, need attention or are
 * working, in the filters' order. Each dot folds in and out, so its neighbours
 * slide over. Screen readers hear one phrase in place of the dots, such as
 * ", including unread and working".
 */
export function GroupSignals({ tasks, tooltips }: GroupSignalsProps) {
  const { attention, working, unread } = groupSignals(tasks);

  const states = [
    unread && "unread",
    attention &&
      (attention === "paused" ? "waiting for a rate limit" : "needing input"),
    working && "working",
  ].filter((state) => typeof state === "string");

  return (
    <>
      <Signal
        show={unread}
        tone="unread"
        label={FILTER_LABELS.unread}
        tooltip={tooltips}
      />
      <Signal
        show={Boolean(attention)}
        tone="attention"
        label={FILTER_LABELS.attention}
        tooltip={tooltips}
      />
      <Signal
        show={working}
        tone="working"
        label={FILTER_LABELS.active}
        tooltip={tooltips}
      />
      {states.length > 0 && (
        <span className="visually-hidden">, including {listed(states)}</span>
      )}
    </>
  );
}
