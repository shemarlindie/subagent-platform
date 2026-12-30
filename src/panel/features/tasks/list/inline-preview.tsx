import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import { statusFilter, totalUnloaded } from "../../../app/state/selectors.ts";
import type { Task } from "../../../app/state/types.ts";
import { Button } from "../../../shared/components/button/button.tsx";
import { Icon } from "../../../shared/components/icons/icons.tsx";
import {
  LoadingSkeleton,
  SkeletonShape,
} from "../../../shared/components/loading-skeleton/loading-skeleton.tsx";
import { LoadingSwap } from "../../../shared/components/loading-skeleton/loading-swap.tsx";
import { MotionContent } from "../../../shared/components/motion/motion-content.tsx";
import { Notice } from "../../../shared/components/notice/notice.tsx";
import { TooltipWrapper } from "../../../shared/components/tooltip.tsx";
import { singleChatProject } from "../../projects/chat-projects.ts";
import { CheckoutLabel } from "../../projects/checkout-label.tsx";
import { checkoutLabel, projectScopeName } from "../../projects/selectors.ts";
import { WorkerReadinessNotice } from "../../providers/worker-readiness-notice.tsx";
import { TaskStatus } from "../shared/status.tsx";

/** The task to feature and totals across the scope, including unloaded completed work. */
function previewSummary(
  tasks: Task[],
  selected: string | undefined,
  unloaded: number,
) {
  const byStatus = Map.groupBy(tasks, statusFilter);
  const attention = byStatus.get("attention") ?? [];
  const working = byStatus.get("active") ?? [];

  const unread = tasks.filter((task) => task.unread).length;

  const task =
    tasks.find((task) => task.id === selected) ??
    attention.at(0) ??
    working.at(0) ??
    tasks.at(0);

  const total = tasks.length + unloaded;

  const counts = [
    total > 0 && `${total} ${total === 1 ? "task" : "tasks"}`,
    working.length > 0 && `${working.length} working`,
    attention.length > 0 &&
      `${attention.length} ${attention.length === 1 ? "needs" : "need"} attention`,
    unread > 0 && `${unread} unread`,
  ].filter(Boolean);

  return { task, counts };
}

export function InlinePreview() {
  const controller = useController();

  const {
    tasks,
    readCompleted,
    project,
    chatProject,
    repository,
    selected,
    projects,
    host,
    busy,
    conversation,
    taskListLoading,
    error,
  } = useSnapshot([
    "tasks",
    "readCompleted",
    "project",
    "chatProject",
    "repository",
    "selected",
    "projects",
    "host",
    "busy",
    "conversation",
    "taskListLoading",
    "error",
  ]);

  const offline = useSnapshot((state) =>
    state.connected ? undefined : state.connection,
  );

  // Summarize the whole scope, independent of the expanded view's list filters.
  const key =
    chatProject === undefined || !tasks.some((task) => !task.archived_at)
      ? (project ?? repository)
      : singleChatProject({ tasks, chatProject, readCompleted });

  const { task, counts } = previewSummary(
    tasks,
    selected,
    totalUnloaded(readCompleted),
  );

  const checkout = task && checkoutLabel(task);

  const openTask = (id: string) =>
    controller.run(async () => {
      await controller.selection.select(id);
      await controller.transport.expand?.();
    });

  return (
    <section className="inline-preview" aria-label="Delegated Work preview">
      <div className="preview-heading">
        <strong>Delegated Work</strong>
        {host.canExpand && (
          <TooltipWrapper label="Open panel">
            <Button
              id="open-panel"
              variant="ghost"
              className="toolbar-icon-button"
              aria-label="Open panel"
              disabled={busy}
              onClick={() =>
                controller.run(async () => {
                  await controller.transport.expand?.();
                })
              }
            >
              <Icon name="expand" size={14} />
            </Button>
          </TooltipWrapper>
        )}
      </div>
      <p className="preview-scope muted">
        {projectScopeName(key, projects)}
        {" · "}
        {conversation ? "This conversation" : "All conversations"}
      </p>
      <LoadingSwap
        className="inline-preview-loading-swap"
        loading={taskListLoading}
        skeleton={
          <LoadingSkeleton label="Loading delegated tasks">
            <div className="preview-counts-skeleton">
              <SkeletonShape className="preview-counts-number" />
              <SkeletonShape className="preview-counts-task" />
              <span className="preview-counts-separator" aria-hidden="true" />
              <SkeletonShape className="preview-counts-number" />
              <SkeletonShape className="preview-counts-active" />
              <span className="preview-counts-separator" aria-hidden="true" />
              <SkeletonShape className="preview-counts-number" />
              <SkeletonShape className="preview-counts-attention" />
            </div>
            <div className="preview-task">
              <div className="preview-task-open">
                <span className="preview-task-title">
                  <SkeletonShape
                    className="preview-title-skeleton"
                    measureText="Task title"
                  />
                </span>
                <small>
                  <SkeletonShape className="task-dot" />
                  <SkeletonShape className="preview-status-label-skeleton" />
                </small>
              </div>
            </div>
          </LoadingSkeleton>
        }
      >
        {offline ? (
          <p role="status">{offline}</p>
        ) : (
          <>
            {counts.length > 0 && (
              <p className="preview-counts" role="status">
                {counts.join(" · ")}
              </p>
            )}
            {task ? (
              <MotionContent
                as="div"
                changeKey={task.id}
                className="preview-task"
              >
                <button
                  type="button"
                  className="preview-task-open"
                  onClick={() => openTask(task.id)}
                >
                  <span className="preview-task-title" title={task.title}>
                    {task.title}
                  </span>
                  <small>
                    <TaskStatus task={task} />
                    {checkout && (
                      <CheckoutLabel
                        checkout={task}
                        label={checkout}
                        className="row-checkout"
                      />
                    )}
                  </small>
                </button>
              </MotionContent>
            ) : (
              <p className="muted">No delegated tasks yet.</p>
            )}
          </>
        )}
      </LoadingSwap>
      <WorkerReadinessNotice />
      {error && (
        <Notice tone="error" message={<span role="alert">{error}</span>} />
      )}
      {!host.canExpand && (
        <p className="muted">Expand this app using the chat controls.</p>
      )}
    </section>
  );
}
