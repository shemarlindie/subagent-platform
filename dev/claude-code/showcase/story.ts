// The Claude Code demo's task: Codex fixes a flaky test, and Claude
// answers its question.
import type { Task } from "../../../src/core/shared/tasks/model.ts";
import type { ChangeFixture } from "../../panel/scenarios/change-fixtures.ts";
import type { PreviewData } from "../../panel/scenarios/live-preview.ts";
import { taskBase } from "../../panel/scenarios/scenario-context.ts";
import { Timeline } from "../../panel/scenarios/timeline.ts";
import { planAt } from "../../panel/showcase/plan.ts";

/** Where the task is, and how much of its last reply has streamed, from 0 to 1. */
export type Moment = { step: number; streamed?: number };

/** The task's steps, in order. */
export const STEP = {
  reproducing: 0,
  asking: 1,
  fixing: 2,
  testing: 3,
  replying: 4,
  done: 5,
};

export const STORY_REPOSITORY = "/demo/acme-api";
const ANSWER = "Change the token check";

// The pane adds the date to times from any other day.
const startedAt = `${new Date().toISOString().slice(0, 10)}T09:00:00.000Z`;
const RUNTIME_MS = 94_000;

const reply =
  "The login test now uses a fixed time and passed 200 runs.\n\nThe token check read the real clock, so the test failed whenever a second ticked over. It now takes the time as an argument.";

const steps = ["Reproduce the failure", "Fix the token check", "Run the tests"];

export const storyTask: Task = {
  ...taskBase,
  id: "showcase-login-test",
  title: "Fix the flaky login test",
  description:
    "The login test fails about once in 50 runs. Find out why and fix it. Keep the change small.",
  provider: "codex",
  session_id: "showcase-codex",
  model: "gpt-6.3-astra",
  reasoning_effort: "medium",
  worker_profile: "implementer",
  provider_options: {
    codex: {
      permission_profile: "ask",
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

const QUESTION = "Change the token check, or only the test?";

const question: Pick<Task, "status" | "waiting_reason" | "pending_input"> = {
  status: "waiting",
  waiting_reason: "waiting_for_user",
  pending_input: {
    id: "showcase-question",
    tool: "AskUserQuestion",
    kind: "question",
    input: {
      questions: [
        {
          question: QUESTION,
          header: "Fix",
          multiSelect: false,
          options: [{ label: ANSWER }, { label: "Only the test" }],
        },
      ],
    },
  },
};

/** The task, its events and any streaming reply at a moment. */
export function storyAt({ step, streamed = 0 }: Moment): PreviewData {
  const t = new Timeline(storyTask.id, startedAt, 1);

  const say = (text: string) =>
    t.add("agent.message", {
      role: "assistant",
      phase: "commentary",
      message_id: `showcase-message-${t.events.length}`,
      text,
    });

  t.add("task.started", { turn: 1 });
  say("I'll run the login test in a loop to catch the failure.");

  if (step >= STEP.asking) {
    say("Found it. The test and the token check each read the clock.");
  }

  if (step >= STEP.fixing) {
    t.add("agent.input_decision", {
      request_id: "showcase-question",
      approved: true,
      authority: "parent",
      answers: { [QUESTION]: ANSWER },
    });

    say("I'll pass the time in from the caller.");
  }

  if (step >= STEP.testing) say("Running the login test 200 times.");
  const done = step >= STEP.done;

  if (done) {
    t.add("agent.completed", { duration_ms: RUNTIME_MS });
    t.reply(reply);

    t.add("task.turn_ended", {
      turn: 1,
      outcome: "completed",
      runtime_ms: RUNTIME_MS,
      cost_usd: null,
    });

    t.add("task.completed");
  }

  const current = [0, 0, 1, 2, 3][step] ?? steps.length;

  const task: Task = {
    ...storyTask,
    ...(step === STEP.asking && question),
    ...(done
      ? { status: "completed", runtime_ms: RUNTIME_MS, completed_at: t.end }
      : { plan: { steps: planAt(steps, current) } }),
    updated_at: t.end,
  };

  const draft =
    step === STEP.replying
      ? {
          message_id: "showcase-reply",
          text: reply.slice(0, Math.ceil(reply.length * streamed)),
        }
      : undefined;

  return {
    tasks: [task],
    taskFor: (task) => task,
    eventsFor: (id) => (id === task.id ? t.events : []),
    draftFor: (id) => (id === task.id ? draft : undefined),
    revision: `showcase:${step}`,
  };
}

/** Whether Codex has edited its files yet. */
export const storyEdited = ({ step }: Moment) => step >= STEP.testing;

const lines = (...text: string[]) => `${text.join("\n")}\n`;

const TOKEN = "src/auth/token.ts";
const TEST = "tests/login.test.ts";

export const storyChanges = (edited: boolean): ChangeFixture => ({
  base: {
    [TOKEN]: lines(
      "export type Token = { sub: string; exp: number };",
      "",
      "export function isExpired(token: Token) {",
      "  return token.exp <= Date.now() / 1000;",
      "}",
    ),
    [TEST]: lines(
      'import { isExpired } from "../src/auth/token";',
      "",
      'test("accepts a token until it expires", () => {',
      '  const token = { sub: "ana", exp: Math.ceil(Date.now() / 1000) };',
      "  expect(isExpired(token)).toBe(false);",
      "});",
    ),
  },
  turns: edited
    ? [
        {
          [TOKEN]: lines(
            "export type Token = { sub: string; exp: number };",
            "",
            "export function isExpired(token: Token, now = Date.now()) {",
            "  return token.exp * 1000 <= now;",
            "}",
          ),
          [TEST]: lines(
            'import { isExpired } from "../src/auth/token";',
            "",
            'const NOW = Date.parse("2026-01-01T00:00:00Z");',
            "",
            'test("accepts a token until it expires", () => {',
            '  const token = { sub: "ana", exp: NOW / 1000 + 1 };',
            "  expect(isExpired(token, NOW)).toBe(false);",
            "});",
          ),
        },
      ]
    : [],
});
