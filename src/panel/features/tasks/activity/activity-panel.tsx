import { Tabs } from "@base-ui/react/tabs";
import { useMemo } from "react";

import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import { useSessionState } from "../../../app/state/session/use-session-state.ts";
import type { Task } from "../../../app/state/types.ts";
import { LoadingSwap } from "../../../shared/components/loading-skeleton/loading-swap.tsx";
import type { UserDateTimePreferences } from "../../../shared/utils/user-date-time.ts";
import { messageAttachments } from "../chat/chat-state.ts";
import { ActivitySkeleton } from "./activity-skeleton.tsx";
import {
  turnStart,
  type ActivityFocus,
  type ActivityView,
} from "./event-history.ts";
import { EventList } from "./event-list.tsx";
import { TurnActivityBanner } from "./turn-activity-banner.tsx";

type ActivityPanelProps = {
  task?: Task;
  taskId: string;
  preferences: UserDateTimePreferences;
};

/** Keep the latest list mounted and inactive while a separate turn loads. */
export function ActivityPanel({
  task,
  taskId,
  preferences,
}: ActivityPanelProps) {
  const controller = useController();

  const {
    tab,
    activityFocus,
    events,
    droppedEvents,
    loadingTaskHistory,
    chat,
  } = useSnapshot([
    "tab",
    "activityFocus",
    "events",
    "droppedEvents",
    "loadingTaskHistory",
    "chat",
  ]);

  // Chat reads messages with their attachments, which Activity lists too.
  const attachments = useMemo(
    () => messageAttachments(chat, taskId),
    [chat, taskId],
  );

  const [reading] = useSessionState(
    "task",
    taskId,
    (state) => state.reading.activity,
  );

  const focus = activityFocus?.task === taskId ? activityFocus : undefined;
  const range = focus?.range;
  const loadingTurn = range === "loading";

  const loadingLatest =
    !task || (loadingTaskHistory === taskId && events[0]?.task_id !== taskId);

  const busy = loadingTurn || loadingLatest;

  const { view, turn, eventId } = activityView(
    { events, dropped: droppedEvents },
    focus,
  );

  const request = focus?.request;

  const rowFocus = useMemo(
    () =>
      eventId === undefined || request === undefined
        ? undefined
        : { eventId, request },
    [eventId, request],
  );

  return (
    <Tabs.Panel
      value="activity"
      className="activity-panel"
      keepMounted
      aria-busy={busy || undefined}
    >
      <div className="activity-content">
        {range && (
          <TurnActivityBanner
            turn={focus.turn}
            loading={loadingTurn}
            onShowLatest={() => controller.taskDetails.showLatest()}
          />
        )}
        <LoadingSwap
          loading={busy}
          busy={false}
          skeleton={<ActivitySkeleton announce={!loadingTurn} />}
        >
          {task && (range || !loadingLatest) && (
            <EventList
              key={turn === undefined ? undefined : request}
              task={task}
              turn={turn}
              reading={turn === undefined ? reading : undefined}
              {...view}
              attachments={attachments}
              preferences={preferences}
              active={tab === "activity" && !loadingTurn}
              running={
                !range && task.status === "running" && !task.pending_input
              }
              focus={rowFocus}
            />
          )}
        </LoadingSwap>
      </div>
    </Tabs.Panel>
  );
}

/** Use a separate page only for a turn outside the latest window. */
function activityView(latest: ActivityView, focus?: ActivityFocus) {
  if (!focus || focus.range === "loading") return { view: latest };

  if (!focus.range) {
    return { view: latest, eventId: turnStart(latest, focus.turn) };
  }

  return {
    view: focus.range,
    turn: focus.turn,
    eventId: focus.range.events[0]?.id,
  };
}
