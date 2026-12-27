import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { BudgetRaise } from "../../../../core/shared/tasks/model.ts";
import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import { useSessionState } from "../../../app/state/session/use-session-state.ts";
import type { Snapshot, Task } from "../../../app/state/types.ts";
import { ScrollLatestButton } from "../../../shared/components/scroll-latest-button/scroll-latest-button.tsx";
import { useReadingScroll } from "../evidence/use-reading-scroll.ts";
import { selectedTask } from "../list/selectors.ts";
import { NEW_MESSAGES_ID } from "../unread/new-messages.ts";
import { useMarkRead } from "../unread/use-mark-read.ts";
import { useNewMessagesFrom } from "../unread/use-new-messages-from.ts";
import { composerMode, draftRow } from "./chat-model.ts";
import { ChatProgress } from "./chat-progress.tsx";
import { Composer } from "./composer/composer.tsx";
import { fileNumberFormat, gitSetup } from "./files/file-summary.ts";
import { TurnFilesContext } from "./files/turn-files.tsx";
import { MessageQueue } from "./queue/message-queue.tsx";
import { ChatTimeline } from "./timeline/chat-timeline.tsx";

type ChatPanelProps = { task?: Task; taskId: string };

type BudgetRaiseDraft = { taskId: string; value: BudgetRaise };

/** The last visible message, including paragraphs added to a streaming reply. */
function chatEnd(state: Snapshot) {
  const task = selectedTask(state);
  const items = state.chat?.items;
  const last = (task && draftRow(task, state.draft, items)) ?? items?.at(-1);

  return {
    id: last?.id,
    text: last?.kind === "message" ? last.message.text : undefined,
  };
}

/**
 * The task as a conversation, with the composer always at the bottom.
 * Memoized because `EvidenceTabs` renders for every Activity, changes or host
 * update, which the Chat footer doesn't show.
 */
export const ChatPanel = memo(function ChatPanel({
  task,
  taskId,
}: ChatPanelProps) {
  const controller = useController();
  const [agentFooter, setAgentFooter] = useState<HTMLDivElement | null>(null);

  const [budgetDraft, setBudgetDraft] = useState<BudgetRaiseDraft>(() => ({
    taskId,
    value: {},
  }));

  const [budgetApplyVersion, setBudgetApplyVersion] = useState(0);

  // Chat content renders in the timeline, so only its task is selected here.
  const { tab, chatTask, newer } = useSnapshot(["tab"], (state) => ({
    chatTask: state.chat?.task,
    newer: Boolean(state.chat?.newer),
  }));

  const budgetRaise = budgetDraft.taskId === taskId ? budgetDraft.value : {};

  const changeBudgetRaise = (value: BudgetRaise) =>
    setBudgetDraft({ taskId, value });

  const applyBudgetRaise = async (value: BudgetRaise) => {
    if (!task) return;

    const error = await controller.taskActions.applyBudget(task, value);
    if (!error) setBudgetApplyVersion((version) => version + 1);

    return error;
  };

  const ready = Boolean(task && chatTask === task.id);

  const divider = useNewMessagesFrom(task, ready);
  const newFrom = divider.from;

  const [reading] = useSessionState(
    "task",
    taskId,
    (state) => state.reading.chat,
  );

  const {
    viewportRef,
    pinned,
    setFollowing,
    onReaderResize,
    positionRestored,
    reconcileAfterContentChange,
    resumeFollowing,
    scrollToLatest,
    syncAfterRender,
  } = useReadingScroll({
    reading,
    active: tab === "chat",
    ready,
    blockScrollWhileLoading: true,
    reportPositionRestored: true,
    itemAttribute: "data-chat-item",
    // A streaming reply keeps growing, so rows only fade in as they arrive,
    // while the view glides to follow them. Short of the latest, the reader
    // follows nothing.
    animateRows: "arrivals",
    follow: newer ? false : "smoothly",
    syncInChild: true,
    focus:
      newFrom === undefined
        ? undefined
        : {
            id: NEW_MESSAGES_ID,
            request: divider.request,
            reveal: divider.reveal,
          },
  });

  // The task list disconnects Chat's effects. Compare the live conversation
  // before the timeline follows it again, even if its first render is stale.
  const covered = useRef<ReturnType<typeof chatEnd>>(undefined);

  useLayoutEffect(
    () => () => {
      const state = controller.getSnapshot();

      if (state.browsing && tab === "chat" && ready && pinned) {
        covered.current = chatEnd(state);
        setFollowing(false);
      }
    },
    [controller, tab, ready, pinned, setFollowing],
  );

  const restoreChat = () => {
    const before = covered.current;

    if (before) {
      covered.current = undefined;
      const now = chatEnd(controller.getSnapshot());
      if (before.id === now.id && before.text === now.text) setFollowing(true);
    }

    syncAfterRender();
  };

  useMarkRead({
    task,
    ready: ready && positionRestored,
    atLatest: pinned && !newer,
  });

  // Sending or returning to the latest from a window short of it first reads
  // the latest page. The view scrolls once that page renders, so it follows
  // the rows that arrive with it.
  const scrollOnLatest = useRef<() => void>(undefined);

  useLayoutEffect(() => {
    if (newer) return;
    scrollOnLatest.current?.();
    scrollOnLatest.current = undefined;
  }, [newer]);

  const returnToLatest = (scroll: () => void) => () => {
    if (!newer) return scroll();
    scrollOnLatest.current = scroll;
    controller.run(() => controller.taskDetails.loadLatestChat());
  };

  const unread = Boolean(task?.unread);
  const command = useSnapshot((state) => gitSetup(task, state.projects));
  const locale = useSnapshot((state) => state.host.locale);
  const removed = task?.workspace_removed;

  const disclosure = useRef<{ element: HTMLElement; height: number }>(
    undefined,
  );

  const files = useMemo(
    () => ({
      removed,
      command,
      numbers: fileNumberFormat(locale),
      onToggle(element: HTMLElement) {
        if (disclosure.current?.element !== element) {
          disclosure.current = {
            element,
            height: element.getBoundingClientRect().height,
          };
        }
      },
    }),
    [removed, command, locale],
  );

  // A quick double toggle can finish without resizing anything. Only hold
  // the reader's place on frames where the disclosure itself changed height.
  const onContentChange = useCallback(() => {
    const current = disclosure.current;

    if (current?.element.isConnected) {
      const height = current.element.getBoundingClientRect().height;

      if (height !== current.height) {
        current.height = height;

        return onReaderResize();
      }
    }

    disclosure.current = undefined;
    reconcileAfterContentChange();
  }, [onReaderResize, reconcileAfterContentChange]);

  return (
    <div className="chat chat-with-history">
      <TurnFilesContext value={files}>
        <ChatTimeline
          key={taskId}
          agentFooter={agentFooter}
          task={task}
          viewportRef={viewportRef}
          positionRestored={positionRestored}
          onContentChange={onContentChange}
          onRendered={restoreChat}
          budgetRaise={budgetRaise}
          onBudgetRaiseChange={changeBudgetRaise}
          onBudgetApply={applyBudgetRaise}
          newMessages={divider}
        />
      </TurnFilesContext>
      <div className="chat-footer">
        {/* Never replace a saved reading position with the empty loading layout. */}
        <ScrollLatestButton
          show={ready && positionRestored && !pinned}
          direction="down"
          label={
            unread ? "Scroll to unread messages" : "Scroll to latest message"
          }
          className="chat-scroll-latest"
          badge={
            unread && (
              <span className="scroll-latest-unread" aria-hidden="true" />
            )
          }
          onClick={returnToLatest(scrollToLatest)}
        />
        <ChatProgress
          agentFooterRef={setAgentFooter}
          task={task}
          onPlanResize={pinned ? resumeFollowing : undefined}
        />
        {/* Keyed so switching tasks swaps the queue instead of animating its rows. */}
        {task && (
          <MessageQueue
            key={`queue:${task.id}`}
            taskId={task.id}
            pending={task.pending_steers}
            queue={task.queue}
            paused={Boolean(task.queue_paused)}
            retry={task.retry_pending}
            steerable={composerMode(task) === "busy"}
          />
        )}
        {/* Keyed so draft and errors stay with their task. */}
        {!task?.project_review && !task?.project_cancelled && (
          <Composer
            key={`composer:${taskId}`}
            task={task}
            taskId={taskId}
            budgetApplyVersion={budgetApplyVersion}
            disabled={!ready}
            onSend={returnToLatest(resumeFollowing)}
            onCollapse={pinned ? resumeFollowing : undefined}
          />
        )}
      </div>
    </div>
  );
});
