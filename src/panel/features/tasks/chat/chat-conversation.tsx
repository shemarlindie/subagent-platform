import { useMemo, type ReactNode } from "react";

import { useSnapshot } from "../../../app/state/controller-context.tsx";
import { groupImages, sentRows } from "./chat-model.ts";
import { ChatProgress } from "./chat-progress.tsx";
import { ChatTimeline, type TimelineProps } from "./timeline/chat-timeline.tsx";
import { childTurns } from "./timeline/child-turns.ts";
import { useChatProgress } from "./use-chat-progress.tsx";

type ChatConversationProps = TimelineProps & {
  taskId: string;
  scrollButton: ReactNode;
  children: ReactNode;
  onPlanResize?: () => void;
};

/** Keep child state across moves between history and the footer. Draft updates stay in the timeline. */
export function ChatConversation({
  taskId,
  scrollButton,
  children,
  onPlanResize,
  ...props
}: ChatConversationProps) {
  const { task } = props;
  const { chat } = useSnapshot(["chat"]);
  const taskChat = task && chat?.task === task.id ? chat : undefined;

  const activeTurn =
    task?.status === "running" || task?.status === "waiting"
      ? task.turn
      : undefined;

  const rows = useMemo(() => {
    if (!taskChat) return undefined;

    const { timeline, pinned } = childTurns(
      taskChat.items,
      task?.turn,
      activeTurn,
    );

    return { items: groupImages(timeline), pinned };
  }, [taskChat, task?.turn, activeTurn]);

  const { agents, plan, historyCard } = useChatProgress(
    taskId,
    task?.plan,
    rows?.pinned ?? [],
  );

  return (
    <>
      <ChatTimeline
        {...props}
        taskChat={taskChat}
        items={task && rows ? sentRows(task, rows.items) : undefined}
        historyCard={historyCard}
      />
      <div className="chat-footer">
        {scrollButton}
        <ChatProgress
          task={task}
          agents={agents}
          plan={plan}
          onPlanResize={onPlanResize}
        />
        {children}
      </div>
    </>
  );
}
