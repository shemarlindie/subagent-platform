import { useCallback, useState } from "react";

import {
  useController,
  useSnapshot,
} from "../../../app/state/controller-context.tsx";
import type { Task } from "../../../app/state/types.ts";
import { Button } from "../../../shared/components/button/button.tsx";
import { Checkbox } from "../../../shared/components/checkbox/checkbox.tsx";
import { LoadingSwap } from "../../../shared/components/loading-skeleton/loading-swap.tsx";
import { LoadingSpinner } from "../../../shared/components/loading-spinner/loading-spinner.tsx";
import { Presence } from "../../../shared/components/motion/presence.tsx";
import { BackButton } from "../../../shared/components/navigation/back-button.tsx";
import { PageFrame } from "../../../shared/components/navigation/page-frame.tsx";
import { Notice } from "../../../shared/components/notice/notice.tsx";
import { useProjectRead } from "../../projects/use-project-read.ts";
import { TaskChangeError } from "../controls/task-batches.ts";
import { ArchiveDeleteConfirm } from "./archive-delete-confirm.tsx";
import { ArchivedTaskRow } from "./archived-task-row.tsx";
import { readArchivedTasks } from "./project-archive.ts";

type ProjectArchiveProps = {
  repository?: string;
  name: string;
  onBack: () => void;
};

/**
 * A project's archived tasks from every chat, newest archive first. The user
 * unarchives or deletes the selected tasks, or all of them when none are
 * selected. It reads its own list because the task list leaves archived
 * tasks out and may be scoped to another project.
 */
export function ProjectArchive({
  repository,
  name,
  onBack,
}: ProjectArchiveProps) {
  const controller = useController();

  const { undoRevision, busy, connected } = useSnapshot([
    "undoRevision",
    "busy",
    "connected",
  ]);

  const {
    value,
    lastValue: tasks,
    error,
    reload,
  } = useProjectRead(JSON.stringify([repository, undoRevision]), () =>
    readArchivedTasks(controller, { repository }),
  );

  const [previous, setPrevious] = useState<Task[]>();
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState<string[]>([]);
  // A cancelled review can still be mounted while it animates out.
  const [reviewId, setReviewId] = useState(0);
  const [pending, setPending] = useState(false);

  // Undo and partial deletion can shrink the reviewed set, never expand it.
  if (tasks && tasks !== previous) {
    setPrevious(tasks);
    const ids = new Set(tasks.map((task) => task.id));
    setChecked(new Set([...checked].filter((id) => ids.has(id))));
    setDeleting(deleting.filter((id) => ids.has(id)));
  }

  const listed = tasks ?? [];

  const targets = checked.size
    ? listed.filter((task) => checked.has(task.id))
    : listed;

  const scope = checked.size ? "selected" : "all";

  const disabled = pending || busy || !connected || !value;
  const confirming = deleting.length > 0;
  const locked = disabled || confirming;

  // Runs a change, then reads the archive again for what the service did.
  const act = (action: () => Promise<unknown>) =>
    controller.run(async () => {
      setPending(true);

      try {
        await action();
      } finally {
        setPending(false);
        reload();
      }
    });

  const unarchive = () =>
    act(async () => {
      const { failure } = await controller.taskActions.archive.setArchived(
        targets,
        false,
      );

      if (failure) throw new TaskChangeError(failure);
    });

  const reviewDeletion = () => {
    setReviewId((id) => id + 1);
    setDeleting(targets.map((task) => task.id));
  };

  const remove = (deleteReviewed: () => Promise<void>) =>
    act(async () => {
      try {
        await deleteReviewed();
      } catch (error) {
        throw new TaskChangeError({ count: deleting.length, error });
      }

      setDeleting([]);
      await controller.refresh();
    });

  // Stable, so checking one row renders only that row.
  const check = useCallback(
    (id: string, value: boolean) =>
      setChecked((ids) => {
        const next = new Set(ids);

        if (value) next.add(id);
        else next.delete(id);

        return next;
      }),
    [],
  );

  return (
    <PageFrame
      title={repository ? `${name} archive` : name}
      headingId="project-archive-heading"
      back={<BackButton label="Projects" disabled={pending} onClick={onBack} />}
    >
      <div className="project-archive">
        {listed.length > 0 && (
          <p className="form-note">
            {repository
              ? "Includes tasks from all chats and linked worktrees."
              : "These tasks are outside your saved projects."}
          </p>
        )}
        {error !== undefined && (
          <Notice
            tone="error"
            role="alert"
            message={error}
            inlineAction={<Button onClick={() => reload()}>Retry</Button>}
          />
        )}
        <LoadingSwap
          loading={!tasks && error === undefined}
          skeleton={<LoadingSpinner />}
        >
          {listed.length ? (
            <>
              <div className="project-archive-toolbar">
                <label className="project-archive-select">
                  <Checkbox
                    checked={checked.size === listed.length}
                    indeterminate={
                      checked.size > 0 && checked.size < listed.length
                    }
                    disabled={locked}
                    onCheckedChange={(value) =>
                      setChecked(
                        new Set(value ? listed.map((task) => task.id) : []),
                      )
                    }
                  />
                  {checked.size
                    ? `${checked.size} of ${listed.length} selected`
                    : `${listed.length} archived`}
                </label>
                <div className="project-archive-actions">
                  <Button
                    disabled={locked}
                    data-action="unarchive"
                    onClick={unarchive}
                  >
                    Unarchive {scope}
                  </Button>
                  <Button
                    className="archive-delete"
                    disabled={locked}
                    data-action="delete"
                    onClick={reviewDeletion}
                  >
                    Delete {scope}
                  </Button>
                </div>
              </div>
              <Presence show={confirming}>
                <ArchiveDeleteConfirm
                  key={reviewId}
                  taskIds={deleting}
                  pending={disabled}
                  onCancel={() => setDeleting([])}
                  // A restored task fails the review, so list what's left.
                  onReviewFailed={() => reload()}
                  onConfirm={remove}
                />
              </Presence>
              <ul className="archived-tasks" aria-label="Archived tasks">
                {listed.map((task) => (
                  <ArchivedTaskRow
                    key={task.id}
                    task={task}
                    showCheckout={
                      task.repository !== repository || !!task.checkout_branch
                    }
                    checked={checked.has(task.id)}
                    disabled={locked}
                    onCheck={check}
                  />
                ))}
              </ul>
            </>
          ) : (
            tasks && (
              <p className="help empty-state">
                {repository
                  ? "Tasks you archive in this project and its worktrees appear here."
                  : "No archived tasks outside your saved projects."}
              </p>
            )
          )}
        </LoadingSwap>
      </div>
    </PageFrame>
  );
}
