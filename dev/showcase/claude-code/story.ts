// Codex reviews guest projects and explains what happens if an upload fails.
import type { Task } from "../../../src/core/shared/tasks/model.ts";
import type { PlanStep } from "../../../src/core/shared/tasks/plan-contract.ts";
import { taskBase } from "../../panel/scenarios/scenario-context.ts";
import { Timeline } from "../../panel/scenarios/timeline.ts";
import {
  followUp,
  STORY_REPOSITORY,
  storyData,
  turnStartedAt,
  type Moment,
} from "../story.ts";

/** The task's steps, in order. */
export const STEP = {
  reading: 0,
  tracing: 1,
  checking: 2,
  finding: 3,
  followUp: 4,
  advice: 5,
};

export const QUESTION = "What happens if the upload fails?";

const finding =
  "signup.ts:42 deletes the local draft before the server confirms the upload.";

const advice = [
  "The project is lost. Clear the local copy only after the upload succeeds.",
  "",
  "```ts",
  "await uploadProject(project);",
  "clearLocalDraft(project.id);",
  "```",
].join("\n");

// The pane adds the date to times from any other day.
const startedAt = `${new Date().toISOString().slice(0, 10)}T09:00:00.000Z`;

const steps = [
  "Read the diff",
  "Follow the draft through signup",
  "Check what happens if the upload fails",
];

/** Marks the current review step in progress and earlier steps complete. */
const planAt = (current: number): PlanStep[] =>
  steps.map((content, index) => {
    if (index === current) return { content, status: "in_progress" };

    return { content, status: index < current ? "completed" : "pending" };
  });

export const storyTask: Task = {
  ...taskBase,
  id: "showcase-guest-review",
  title: "Review guest projects",
  description: "Review the uncommitted guest signup changes.",
  provider: "codex",
  session_id: "showcase-codex",
  model: "gpt-6.3-astra",
  reasoning_effort: "medium",
  worker_profile: "reviewer",
  provider_options: {
    codex: {
      permission_profile: "read-only",
      project_config: true,
      integrations: false,
      subagents: true,
      approval_decider: "user",
      context_usage: {
        total_tokens: 32100,
        window_tokens: 200000,
        auto_compact_tokens: null,
        categories: [],
      },
    },
  },
  created_by: "parent",
  repository: STORY_REPOSITORY,
  workspace_strategy: "current_repo",
  status: "running",
  run_started_at: startedAt,
  created_at: startedAt,
  updated_at: startedAt,
};

/** The task, its events and any streaming reply at a moment. */
export function storyAt({ step, streamed = 1 }: Moment) {
  const t = new Timeline(storyTask.id, startedAt, 1);
  t.add("task.started", { turn: 1 });

  for (let current = 0; current <= Math.min(step, steps.length); current++) {
    t.add("agent.plan", { steps: planAt(current) });
  }

  if (step >= STEP.finding) {
    t.add("task.plan_ended", { steps: planAt(steps.length) }, 0);
  }

  const second = step >= STEP.followUp;
  const turn = second ? 2 : 1;
  const reply = second ? advice : finding;
  const replying = step === STEP.finding || step === STEP.advice;
  const done = replying && streamed === 1;

  function finish(text: string, turn: number, runtime: number) {
    t.add("agent.completed", { duration_ms: runtime })
      .reply(text, turn)
      .add("task.turn_ended", {
        turn,
        outcome: "completed",
        runtime_ms: runtime,
        cost_usd: null,
      })
      .add("task.completed");
  }

  if (second || done) finish(finding, 1, 24000);
  if (second) followUp(t, QUESTION);
  if (second && done) finish(advice, 2, 7000);

  const task: Task = {
    ...storyTask,
    turn,
    run_started_at: turnStartedAt(t),
    ...(!second && !done && { plan: { steps: planAt(step) } }),
    ...(done && {
      status: "completed",
      runtime_ms: second ? 31000 : 24000,
      completed_at: t.end,
    }),
    updated_at: t.end,
  };

  const draft =
    replying && !done
      ? {
          message_id: "showcase-reply-" + turn,
          text: reply.slice(0, Math.ceil(reply.length * streamed)),
        }
      : undefined;

  return storyData(
    task,
    t.events,
    draft,
    `showcase:${step}:${t.events.length}`,
  );
}
