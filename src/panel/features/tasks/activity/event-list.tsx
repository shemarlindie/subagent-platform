import { memo, useContext } from "react";

import type { MessageAttachment } from "../../../../core/shared/attachments/model.ts";
import { TURN_CLOSING_EVENTS } from "../../../../core/shared/tasks/activity/activity-tail.ts";
import {
  activityRows,
  thinkingSpan,
} from "../../../../core/shared/tasks/activity/activity-timeline.ts";
import { REQUEST_ID } from "../../../../core/shared/tasks/conversation/messages.ts";
import { ControllerContext } from "../../../app/state/controller-context.tsx";
import type { Event, Task } from "../../../app/state/types.ts";
import { ScrollLatestButton } from "../../../shared/components/scroll-latest-button/scroll-latest-button.tsx";
import type { UserDateTimePreferences } from "../../../shared/utils/user-date-time.ts";
import type { ReadingState } from "../evidence/reading-state.ts";
import { useReadingScroll } from "../evidence/use-reading-scroll.ts";
import { ActivityGroupCard } from "./activity-group-card.tsx";
import { groupAttachments } from "./activity-row.ts";
import {
  describeDropped,
  EVENT_TAIL_SIZE,
  type DroppedSummary,
} from "./event-history.ts";
import { TaskRequestActivity } from "./task-request-activity.tsx";

function DroppedNote({ summary }: { summary: DroppedSummary }) {
  const { headline, details } = describeDropped(summary);

  return (
    <>
      {" "}
      {headline}
      {details.length > 0 && <span> {details.join(" · ")}.</span>}
    </>
  );
}

interface EventListProps {
  task?: Task;
  events: Event[];
  reading?: ReadingState;
  active?: boolean;
  /** What fell off the front of `events`, tallied by the event reader. */
  dropped?: DroppedSummary;
  /** The task's message attachments by message id. */
  attachments?: ReadonlyMap<string, MessageAttachment[]>;
  /** The worker is mid-turn, so a thinking row with nothing after it is still going. */
  running?: boolean;
  /** The host's locale and time zone, which Chat's timestamps follow too. */
  preferences?: UserDateTimePreferences;
  /** The turn whose own events these are, rather than the latest activity. */
  turn?: number;
  /** An event whose row to bring to the top; a new request asks again. */
  focus?: ActivityRowFocus;
}

function TrimmedNote({
  events,
  dropped,
  turn,
}: Pick<EventListProps, "events" | "dropped" | "turn">) {
  return (
    <p className="help activity-trimmed-note">
      <span className="activity-trimmed-lead">
        {turn === undefined
          ? `Showing the most recent ${EVENT_TAIL_SIZE} events.`
          : `Showing the last ${EVENT_TAIL_SIZE} events of turn ${turn}.`}
      </span>
      {dropped && dropped.task_id === events[0]?.task_id && (
        <DroppedNote summary={dropped} />
      )}
    </p>
  );
}

type ActivityRowFocus = { eventId: number; request: number };

/** The turn opens at its first row, including the initial request if visible. */
function readingFocus(
  rows: ReturnType<typeof activityRows>,
  focus: ActivityRowFocus,
  turn?: number,
  request?: Task,
) {
  const row =
    turn !== undefined
      ? rows[0]
      : rows.find(({ group }) =>
          group.events.some((event) => event.id === focus.eventId),
        );

  if (!row) return undefined;

  return {
    id:
      request && row === rows[0]
        ? `activity-${request.id}-request`
        : row.group.id,
    request: focus.request,
  };
}

/** A later turn can add runtime even if it ends without completing the task. */
function runtimeCompletion(events: Event[], turn?: number, task?: Task) {
  if (turn !== undefined && turn !== task?.turn) return;

  const end = events.findLast(
    ({ type }) =>
      type === "task.turn_ended" || TURN_CLOSING_EVENTS.includes(type),
  );

  return end?.type === "task.completed" ? end : undefined;
}

// Polls keep the same events array when nothing changed, so a hidden tab skips work.
export const EventList = memo(function EventList({
  task,
  events,
  reading,
  active = true,
  running = false,
  dropped,
  attachments,
  preferences,
  turn,
  focus,
}: EventListProps) {
  const controller = useContext(ControllerContext);
  const started = performance.now();

  const rows = activityRows(events, task?.provider === "codex");

  controller?.timing.observe(
    turn === undefined ? "activity_latest" : "activity_turn",
    "group",
    performance.now() - started,
    { rows: events.length, groups: rows.length },
  );

  const completion = runtimeCompletion(events, turn, task);
  const trimmed = events.length === EVENT_TAIL_SIZE;

  const request =
    !dropped && (turn === undefined || turn === 1) ? task : undefined;

  const ready = events.length > 0 || Boolean(request);

  const { viewportRef, pinned, scrollToLatest } = useReadingScroll({
    reading,
    active,
    ready,
    itemAttribute: "data-activity-id",
    animateRows: true,
    focus: focus && readingFocus(rows, focus, turn, request),
  });

  return (
    <section className="activity-timeline" aria-label="Worker activity">
      <div
        ref={viewportRef}
        className="activity-viewport"
        tabIndex={0}
        role="region"
        aria-label="Activity history"
      >
        {/* Sits where the rail fades in, since the oldest rows are the ones dropped. */}
        {trimmed && (
          <TrimmedNote events={events} dropped={dropped} turn={turn} />
        )}
        {ready ? (
          <div className="timeline" data-trimmed={trimmed || undefined}>
            {request && (
              <TaskRequestActivity
                task={request}
                attachments={attachments?.get(REQUEST_ID)}
                last={rows.length === 0}
                preferences={preferences}
              />
            )}
            {rows.map(({ group, timestamp }, index) => {
              const span = thinkingSpan(group, events);

              // Each card gets only the task state it shows, so a status or
              // runtime change renders the rows it affects.
              return (
                <ActivityGroupCard
                  key={group.id}
                  group={group}
                  timestamp={timestamp}
                  first={index === 0 && !request}
                  last={index === rows.length - 1}
                  span={span}
                  attachments={groupAttachments(group, attachments)}
                  thinking={running && span?.end === null}
                  runtimeMs={
                    group.events[0] === completion
                      ? task?.runtime_ms
                      : undefined
                  }
                  preferences={preferences}
                />
              );
            })}
          </div>
        ) : (
          <p className="help activity-empty">No activity recorded yet.</p>
        )}
      </div>
      <ScrollLatestButton
        show={ready && !pinned}
        direction="down"
        label={
          turn === undefined
            ? "Scroll to latest activity"
            : `Scroll to the end of turn ${turn}`
        }
        className="activity-scroll-latest"
        onClick={scrollToLatest}
      />
    </section>
  );
});
