// What both demos share.
import type { Draft } from "../../src/core/shared/tasks/conversation/drafts.ts";
import type { Task } from "../../src/core/shared/tasks/model.ts";
import type { PreviewData } from "../panel/scenarios/live-preview.ts";
import type { Timeline } from "../panel/scenarios/timeline.ts";

export const PRODUCT_NAME = "Subagent Platform";
export const STORY_REPOSITORY = "/demo/storefront";

/** Where a task is, and how much of its reply has streamed, from 0 to 1. */
export type Moment = { step: number; streamed?: number };

/** The latest turn starts when the worker picks up the task or a follow-up. */
export const turnStartedAt = (t: Timeline) =>
  t.events.findLast((event) => event.type === "task.started")?.timestamp;

/** The fixtures' reads with a demo's task as the only one. */
export const storyData = (
  task: Task,
  events: ReturnType<PreviewData["eventsFor"]>,
  draft: Draft | undefined,
  step: number,
): PreviewData => ({
  tasks: [task],
  taskFor: (row) => row,
  eventsFor: (id) => (id === task.id ? events : []),
  draftFor: (id) => (id === task.id ? draft : undefined),
  revision: `showcase:${step}:${events.length}`,
});

/** The parent sends a follow-up after reading the first reply. */
export function followUp(t: Timeline, message: string) {
  t.add(
    "task.instruction",
    {
      message_id: "msg_showcase_follow_up",
      message,
      from: "parent",
      delivery: "queue",
    },
    9000,
  )
    .add("task.queued", {}, 100)
    .add("task.started", { turn: 2 }, 300);
}
