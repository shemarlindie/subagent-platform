import type { ProjectReview } from "../../../../shared/projects/project-review.ts";
import type { Task } from "../../../../shared/tasks/model.ts";
import { LruCache } from "../../../platform/lru-cache.ts";
import { fingerprint } from "./project-check.ts";

/** Keeps the worker pinned across a manual confirmation without retaining uploaded bytes. */
export class ManualStarts {
  private pending = new LruCache<
    string,
    { task: Task; draft: string; expires: number }
  >(64);

  ask(task: Task, input: unknown, host: string, review: ProjectReview): never {
    task.project_review = review;

    this.pending.set(review.id, {
      task,
      draft: fingerprint(host, input),
      expires: Date.now() + 15 * 60_000,
    });

    throw new ProjectReviewRequired(review);
  }

  cancel(owner: string, id: string) {
    const entry = this.pending.get(id);
    if (entry?.task.owner === owner) entry.expires = 0;
  }

  take(owner: string, id: string, host: string, input: unknown) {
    const entry = this.pending.get(id);

    if (
      !entry ||
      entry.task.owner !== owner ||
      entry.expires <= Date.now() ||
      entry.draft !== fingerprint(host, input)
    ) {
      throw new Error(
        "The review expired or the draft changed. Start again to review it.",
      );
    }

    entry.expires = 0;

    return entry.task;
  }
}

/** The panel keeps the draft until a task is actually saved. */
export class ProjectReviewRequired extends Error {
  constructor(readonly review: ProjectReview) {
    super("Review project settings before starting.");
  }
}
