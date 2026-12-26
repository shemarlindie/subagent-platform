import { useLayoutEffect, useRef, useState } from "react";

import type { ReviewGroup } from "../../../core/shared/projects/project-review.ts";
import {
  useController,
  useSnapshot,
} from "../../app/state/controller-context.tsx";
import { dialogStale } from "../../app/state/scope-reconciliation.ts";
import type { Snapshot } from "../../app/state/types.ts";
import { Button } from "../../shared/components/button/button.tsx";
import { CardStack } from "../../shared/components/card-stack/card-stack.tsx";
import { Chevron } from "../../shared/components/chevron.tsx";
import { Presence } from "../../shared/components/motion/presence.tsx";
import { defineDialog } from "../../shared/dialogs/dialog-definition.ts";
import { providerName } from "../providers/provider-name.ts";
import { projectTasks } from "./chat-projects.ts";
import { projectScopeName } from "./selectors.ts";
import { StartReviewCard } from "./start-review-card.tsx";
import { reviewCount } from "./start-review.ts";

/** The current chat's pending starts remain reachable with any project filter. */
export function ReviewList() {
  const controller = useController();
  const { projectReviews, busy } = useSnapshot(["projectReviews", "busy"]);
  if (!projectReviews) return null;

  return (
    <Presence show={projectReviews.length > 0}>
      <Button
        className="review-link"
        variant="ghost"
        disabled={busy}
        aria-haspopup="dialog"
        onClick={() => controller.open({ kind: "project-reviews" })}
      >
        <strong>Needs you</strong>
        <span className="task-group-count">
          {reviewCount(projectReviews.length)}
        </span>
        <Chevron />
      </Button>
    </Presence>
  );
}

/** The project picker narrows the task list, but all pending groups stay reachable. */
function initialReview(groups: ReviewGroup[], state: Snapshot) {
  const shown = projectTasks(state.tasks, state.chatProject);
  const visible = new Set(shown.map((task) => task.id));

  const selected = groups.find((group) =>
    group.tasks.some(
      (row) => row.task_id === state.selected && visible.has(row.task_id),
    ),
  );

  return (
    selected ??
    groups.find((group) =>
      group.tasks.some((row) => visible.has(row.task_id)),
    ) ??
    groups[0]
  );
}

/** A failed start can return as a new request or split off from its group. */
function reviewIndex(groups: ReviewGroup[], selected?: ReviewGroup) {
  if (!selected) return 0;
  const exact = groups.findIndex((group) => group.id === selected.id);
  if (exact >= 0) return exact;

  const tasks = new Set(selected.tasks.map((task) => task.task_id));

  const next = groups.findIndex((group) =>
    group.tasks.some((task) => tasks.has(task.task_id)),
  );

  return Math.max(0, next);
}

function ProjectReviews() {
  const controller = useController();
  const selectedStep = useRef<HTMLButtonElement>(null);

  const {
    projectReviews: groups = [],
    projects,
    workers,
    busy,
    dialog,
    stale,
  } = useSnapshot(
    ["projectReviews", "projects", "workers", "busy", "dialog"],
    (state) => ({
      stale: dialogStale(state),
    }),
  );

  const [selected, select] = useState(() =>
    initialReview(groups, controller.getSnapshot()),
  );

  const active = reviewIndex(groups, selected);
  const current = groups[active];

  useLayoutEffect(() => {
    selectedStep.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [active]);

  // A refresh can reorder the list or resolve the open request in another panel.
  useLayoutEffect(() => {
    if (dialog?.kind !== "project-reviews" || busy) return;

    if (!current || stale) {
      controller.dismiss();
    } else if (selected !== current) {
      select(current);
      if (selected?.id === current.id) return;

      (
        selectedStep.current ??
        document.querySelector<HTMLElement>("#dialog .dialog-close")
      )?.focus();
    }
  }, [controller, dialog, busy, current, selected, stale]);

  if (!current || (dialog && stale)) return null;

  return (
    <>
      {groups.length === 1 && (
        <div className="card-progress">
          <span className="card-count">Project</span>
          <strong className="text-ellipsis">
            {projectScopeName(current.repository, projects)}
          </strong>
        </div>
      )}
      <CardStack
        label="Review"
        active={active}
        steps={groups.map((group, index) => (
          <button
            key={group.id}
            type="button"
            ref={index === active ? selectedStep : undefined}
            className="card-step"
            aria-current={index === active ? "step" : undefined}
            disabled={busy}
            onClick={() => select(group)}
            title={group.repository}
          >
            <span className="text-ellipsis">
              {projectScopeName(group.repository, projects)}
            </span>
            <span>· {providerName(group.provider, workers)}</span>
          </button>
        ))}
      >
        {groups.map((group) => (
          <StartReviewCard key={group.id} review={group} />
        ))}
      </CardStack>
    </>
  );
}

export const projectReviewsDialog = defineDialog<"project-reviews">({
  title: () => "Needs you",
  render: () => <ProjectReviews />,
  restoreFocus: () =>
    document.querySelector<HTMLInputElement>(".task-search input"),
});
