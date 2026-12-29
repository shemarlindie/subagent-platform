import type {
  ProjectReview,
  ReviewAnswer,
  ReviewGroup,
} from "../../../core/shared/projects/project-review.ts";
import type { Task } from "../../app/state/types.ts";

/** Project filters do not change which starts a group covers. */
export function taskReview(groups: ReviewGroup[] | undefined, task: Task) {
  const request = task.project_review;
  if (!request) return;

  return groups?.find((group) =>
    group.tasks.some(
      (row) => row.task_id === task.id && row.request_id === request.id,
    ),
  );
}

export function reviewAnswer(
  review: ProjectReview,
  servers: boolean,
): ReviewAnswer {
  return { action: review.kind, ...(review.offer_servers && { servers }) };
}

export const reviewCount = (count: number) =>
  `${count} project review${count === 1 ? "" : "s"}`;
