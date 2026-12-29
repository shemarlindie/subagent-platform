import * as z from "zod";

import { folderChoice } from "./folder-trust.ts";

/** The settings source and effective limits the worker will use. */
export const projectScope = z.strictObject({
  source: z.string(),
  settings: z.boolean(),
  servers: z.boolean(),
  skills: z.boolean().optional(),
  home: z.string().optional(),
  trust: folderChoice.nullable().optional(),
  identity: z.string(),
  checkout: z.string().optional(),
  opening: z.string().optional(),
  exception: z.string().optional(),
  approval_id: z.string().optional(),
});

export type ProjectScope = z.infer<typeof projectScope>;

/** One user decision, independent of tool permissions and generic input. */
export const projectReview = z.strictObject({
  id: z.string(),
  group: z.string(),
  kind: z.enum([
    "allow",
    "trust",
    "restricted",
    "worktree",
    "continue",
    "retry",
  ]),
  provider: z.string(),
  repository: z.string(),
  source: z.string(),
  workspace: z.string().optional(),
  revision: z.string().optional(),
  home: z.string().optional(),
  trust: folderChoice.nullable().optional(),
  integrations: z.boolean().optional(),
  settings_off: z.boolean().optional(),
  offer_servers: z.boolean().optional(),
  servers_off: z.boolean().optional(),
  filter: z.boolean().optional(),
  protections: z.boolean().optional(),
  saved: z.boolean().optional(),
  error: z.string().optional(),
});

export type ProjectReview = z.infer<typeof projectReview>;

export const projectWait = "Waiting for project approval";

const reviewAnswer = z.strictObject({
  action: z.enum([...projectReview.shape.kind.options, "cancel"]),
  servers: z.boolean().optional(),
});

export type ReviewAnswer = z.infer<typeof reviewAnswer>;

export const manualAnswer = reviewAnswer.extend({
  request_id: z.string().min(1),
});

export type ManualAnswer = z.infer<typeof manualAnswer>;

export const groupAnswer = reviewAnswer.extend({
  requests: z
    .array(
      z.strictObject({
        task_id: z.string().min(1),
        request_id: z.string().min(1),
      }),
    )
    .min(1),
});

export type GroupAnswer = z.infer<typeof groupAnswer>;

export interface ReviewGroup extends ProjectReview {
  tasks: {
    task_id: string;
    request_id: string;
    title: string;
    workspace?: string;
  }[];
}

/** Group the already scoped list of waits for display without widening an answer. */
export function groupReviews(
  tasks: Iterable<{
    id: string;
    title: string;
    project_review?: ProjectReview;
  }>,
) {
  const groups = new Map<string, ReviewGroup>();

  for (const task of tasks) {
    const review = task.project_review;
    if (!review) continue;
    const group = groups.get(review.group) ?? { ...review, tasks: [] };

    if (review.servers_off) group.servers_off = true;

    group.tasks.push({
      task_id: task.id,
      request_id: review.id,
      title: task.title,
      workspace: review.workspace,
    });

    groups.set(review.group, group);
  }

  return [...groups.values()];
}
