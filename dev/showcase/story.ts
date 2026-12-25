// What both demos' tasks share.
import type { Draft } from "../../src/core/shared/tasks/conversation/drafts.ts";
import type { Task } from "../../src/core/shared/tasks/model.ts";
import type { PlanStep } from "../../src/core/shared/tasks/plan-contract.ts";
import type { PreviewData } from "../panel/scenarios/live-preview.ts";

export const STORY_REPOSITORY = "/demo/acme-api";

/** Where a task is, and how much of its reply has streamed, from 0 to 1. */
export type Moment = { step: number; streamed?: number };

/** A worker's plan with the step at `current` under way and those before it done. */
export const planAt = (steps: string[], current: number): PlanStep[] =>
  steps.map((content, index) => {
    if (index === current) return { content, status: "in_progress" };

    return { content, status: index < current ? "completed" : "pending" };
  });

/** The fixtures' reads with a demo's task as the only one. */
export const storyData = (
  task: Task,
  events: ReturnType<PreviewData["eventsFor"]>,
  draft: Draft | undefined,
  revision: string,
): PreviewData => ({
  tasks: [task],
  taskFor: (row) => row,
  eventsFor: (id) => (id === task.id ? events : []),
  draftFor: (id) => (id === task.id ? draft : undefined),
  revision,
});
