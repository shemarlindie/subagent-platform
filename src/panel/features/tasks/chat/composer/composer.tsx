import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import {
  useController,
  useSnapshot,
} from "../../../../app/state/controller-context.tsx";
import { useSessionState } from "../../../../app/state/session/use-session-state.ts";
import type { Task } from "../../../../app/state/types.ts";
import { Button } from "../../../../shared/components/button/button.tsx";
import { IconButton } from "../../../../shared/components/button/icon-button.tsx";
import { Icon } from "../../../../shared/components/icons/icons.tsx";
import { LoadingSpinner } from "../../../../shared/components/loading-spinner/loading-spinner.tsx";
import { TooltipWrapper } from "../../../../shared/components/tooltip.tsx";
import { FormFieldError } from "../../../../shared/forms/form-field-error.tsx";
import { FormFieldHint } from "../../../../shared/forms/form-field-hint.tsx";
import { descriptionIds } from "../../../../shared/utils/description-ids.ts";
import { AttachFilesButton } from "../../../attachments/attach-files-button.tsx";
import { DraftAttachments } from "../../../attachments/draft-attachments.tsx";
import { useDraftFiles } from "../../../attachments/use-draft-files.ts";
import { providerName } from "../../../providers/provider-name.ts";
import { composerMode, spentBudget } from "../chat-model.ts";
import { ChatWorking } from "../chat-working.tsx";
import { MessageQueue } from "../queue/message-queue.tsx";
import { CommandMenu } from "./command-menu.tsx";
import { composerLabels, expandLabel, sendBlock } from "./composer-labels.ts";
import { sendDraft, stopTurn, type ComposerDelivery } from "./send-draft.ts";
import { TaskRunSettings } from "./task-run-settings.tsx";
import { useComposerMotion } from "./use-composer-motion.ts";

type ComposerProps = {
  task?: Task;
  taskId: string;
  budgetApplyVersion: number;
  disabled: boolean;
  onSend?: () => void;
  onCollapse?: () => void;
};

/** Subscribe only to the parts of the draft the surrounding controls show. */
function useDraftStatus(taskId: string) {
  const [hasMessage, updateSession] = useSessionState("task", taskId, (state) =>
    Boolean(state.composerDraft.trim()),
  );

  const [error] = useSessionState(
    "task",
    taskId,
    (state) => state.composerError,
  );

  const [sending] = useSessionState(
    "task",
    taskId,
    (state) => state.composerSending,
  );

  const [stopping] = useSessionState(
    "task",
    taskId,
    (state) => state.composerStopping,
  );

  const sendingFeedback = sending ? "Sending…" : undefined;

  const pendingFeedback = stopping
    ? "Stopping the current turn…"
    : sendingFeedback;

  return { hasMessage, updateSession, error, sending, pendingFeedback };
}

/** A pending input starts collapsed without changing the ordinary preference. */
function useComposerToggle(taskId: string, task?: Task) {
  const hidden = Boolean(task?.project_review || task?.project_cancelled);
  const inputRequest = task?.pending_input?.id;
  const inChat = useSnapshot((state) => Boolean(state.conversation));
  const [expandedRequest, setExpandedRequest] = useState<string>();

  const [manuallyCollapsed, updateSession] = useSessionState(
    "task",
    taskId,
    (s) => s.composerCollapsed,
  );

  const collapsed = inputRequest
    ? expandedRequest !== inputRequest
    : (manuallyCollapsed ?? inChat);

  const focusAfterToggle = useRef(false);

  const toggle = (hide: boolean) => {
    focusAfterToggle.current = true;
    // Reopening applies only to this request, preserving the ordinary preference.
    if (inputRequest) setExpandedRequest(hide ? undefined : inputRequest);
    else updateSession({ composerCollapsed: hide });
  };

  const input = useRef<HTMLTextAreaElement>(null);
  const showComposer = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!focusAfterToggle.current) return;
    focusAfterToggle.current = false;
    const ref = collapsed ? showComposer : input;
    ref.current?.focus({ preventScroll: true });
  }, [collapsed]);

  return { collapsed, toggle, input, showComposer, hidden };
}

/**
 * Show activity and queued messages above the input. When the input is
 * collapsed, the activity line hosts Stop and pending feedback.
 *
 * Enter sends or steers. Cmd/Ctrl+Enter queues a later turn. While the
 * worker waits for input, messages can only be queued.
 */
export function Composer({
  task,
  taskId,
  budgetApplyVersion,
  disabled,
  onSend,
  onCollapse,
}: ComposerProps) {
  const controller = useController();

  const { busy, blocked, provider } = useSnapshot(["busy"], (state) => ({
    blocked: task && sendBlock(state, task),
    provider: task ? providerName(task.provider, state.workers) : "agent",
  }));

  const mode = task ? composerMode(task) : "idle";
  const spent = task && spentBudget(task);
  const { hint, sendTooltip, continueLabel } = composerLabels(mode, task);

  const { hasMessage, updateSession, error, sending, pendingFeedback } =
    useDraftStatus(taskId);

  const feedback =
    blocked?.hint ?? pendingFeedback ?? (spent ? undefined : hint);

  const { collapsed, toggle, input, showComposer, hidden } = useComposerToggle(
    taskId,
    task,
  );

  const attachments = useDraftFiles("task", taskId, disabled);
  const box = useRef<HTMLDivElement>(null);
  const [showContinuePrompt, setShowContinuePrompt] = useState(false);
  const previousBudgetApply = useRef(budgetApplyVersion);

  const { container, stopRef, settingsRef } = useComposerMotion(
    collapsed,
    onCollapse,
  );

  // A task started from the new-task composer keeps typing focus here once
  // its events load and the composer is enabled, unless the person has moved
  // focus elsewhere since, such as into a menu that focus would close.
  useEffect(() => {
    const { session } = controller;

    if (hidden || disabled || collapsed) return;
    if (!session.get("task", taskId).composerFocus) return;

    session.update("task", taskId, { composerFocus: undefined });
    const focused = document.activeElement;
    if (focused && focused !== document.body) return;
    input.current?.focus({ preventScroll: true });
  }, [controller, collapsed, disabled, hidden, taskId, input]);

  const promptToContinue = useEffectEvent(() => {
    if (!hasMessage) updateSession({ composerDraft: "Continue" });
    setShowContinuePrompt(true);
    if (collapsed) toggle(false);
    else input.current?.focus({ preventScroll: true });
  });

  useEffect(() => {
    if (previousBudgetApply.current === budgetApplyVersion) return;
    if (!disabled && spent) return;
    previousBudgetApply.current = budgetApplyVersion;
    if (!disabled) promptToContinue();
  }, [budgetApplyVersion, disabled, spent]);

  const send = async (delivery: ComposerDelivery) => {
    if (disabled || !task || spent || blocked) return;

    await sendDraft(controller, task, delivery, () => {
      // Resume following at the gesture, so a later acknowledgement cannot
      // override a reader who scrolls away while delivery is pending.
      onSend?.();
      setShowContinuePrompt(false);
    });
  };

  const stop = async () => {
    if (disabled || !task) return;
    await stopTurn(controller, task);
  };

  const keys = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();

      const queue = event.metaKey || event.ctrlKey;

      // A worker waiting for input can't be steered, so every Enter queues.
      const delivery =
        mode === "idle" || (mode === "busy" && !queue) ? "steer" : "queue";

      controller.run(() => send(delivery));
    }
  };

  const stopButton = (
    <IconButton
      ref={stopRef}
      label="Stop the turn"
      icon="stop-solid"
      size={9}
      className="chat-icon-button"
      data-action="stop"
      disabled={disabled || busy}
      onClick={() => controller.run(stop)}
    />
  );

  const settings = task && <TaskRunSettings ref={settingsRef} task={task} />;

  function collapsedRow() {
    return (
      <div className="chat-composer-toggle-row">
        <Button
          ref={showComposer}
          variant="text"
          className="chat-composer-expand motion-swap"
          aria-expanded={false}
          aria-controls="chat-composer-body"
          disabled={disabled}
          onClick={() => toggle(false)}
        >
          <Icon name="chevron-down" size={11} />
          <span>
            {blocked
              ? blocked.expandLabel
              : expandLabel(spent, hasMessage || attachments.files.length > 0)}
          </span>
        </Button>
        {settings}
      </div>
    );
  }

  function primaryAction() {
    const showSend =
      sending || mode === "idle" || (mode === "busy" && hasMessage && !blocked);

    if (!showSend) return <span className="chat-stop-slot">{stopButton}</span>;

    return (
      <TooltipWrapper
        {...(showContinuePrompt
          ? {
              label: "Press ENTER to continue",
              triggerLabel: continueLabel,
              open: true,
              onOpenChange: setShowContinuePrompt,
              popupClassName: "chat-continue-tooltip",
              arrow: true,
              sideOffset: 14,
            }
          : { label: sendTooltip })}
      >
        <Button
          variant="primary"
          className="chat-icon-button"
          aria-label={sending ? "Sending…" : continueLabel}
          disabled={
            disabled ||
            busy ||
            sending ||
            !hasMessage ||
            Boolean(blocked) ||
            Boolean(spent)
          }
          onClick={() => controller.run(() => send("steer"))}
        >
          {sending ? <LoadingSpinner /> : <Icon name="enter" size={12} />}
        </Button>
      </TooltipWrapper>
    );
  }

  function expandedRow() {
    return (
      <div className="chat-composer-body">
        <DraftAttachments attachments={attachments} disabled={disabled} />
        <div className="chat-composer-input-row">
          <IconButton
            label="Hide composer"
            icon="chevron-down"
            size={11}
            className="chat-icon-button chat-composer-collapse"
            aria-expanded={true}
            aria-controls="chat-composer-body"
            disabled={disabled}
            onClick={() => toggle(true)}
          />
          <div
            className="chat-composer-box"
            ref={box}
            {...attachments.dropTarget}
          >
            <CommandMenu
              anchor={box}
              task={blocked ? undefined : task}
              sessionId={taskId}
              onKeyDown={keys}
              textarea={{
                ref: input,
                id: "chat-composer",
                "aria-label": "Message",
                disabled,
                "aria-describedby": descriptionIds(
                  feedback ? "chat-composer-hint" : undefined,
                  error ? "chat-composer-error" : undefined,
                ),
                rows: 1,
                maxLength: 20000,
                placeholder: `Work with ${provider}`,
              }}
            />
            <div className="chat-composer-actions">
              <AttachFilesButton
                disabled={disabled}
                onFiles={attachments.add}
              />
              {primaryAction()}
            </div>
          </div>
        </div>
        <div className="chat-composer-meta chat-composer-field-feedback">
          <div role="status">
            <FormFieldHint id="chat-composer-hint" message={feedback} />
          </div>
          {settings}
        </div>
      </div>
    );
  }

  const messageField = hidden ? null : (
    <div
      ref={container}
      id="chat-composer-body"
      className="chat-composer"
      data-loading={disabled || undefined}
      aria-busy={disabled || sending || undefined}
    >
      {collapsed ? collapsedRow() : expandedRow()}
      <FormFieldError
        id="chat-composer-error"
        className="chat-error chat-composer-field-feedback"
        message={error}
      />
    </div>
  );

  return (
    <div className="chat-controls">
      <ChatWorking
        task={task}
        feedback={collapsed ? pendingFeedback : undefined}
      />
      {!hidden && collapsed && mode !== "idle" && stopButton}
      {task && (
        <MessageQueue
          taskId={task.id}
          pending={task.pending_steers}
          queue={task.queue}
          paused={Boolean(task.queue_paused)}
          retry={task.retry_pending}
          steerable={mode === "busy"}
        />
      )}
      {messageField}
    </div>
  );
}
