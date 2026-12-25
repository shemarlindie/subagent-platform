// The Codex demo's chat and task: Claude reviews a fix, and Codex asks for one
// more check.
import type { Draft } from "../../../src/core/shared/tasks/conversation/drafts.ts";
import type { Task } from "../../../src/core/shared/tasks/model.ts";
import {
  settingOptions,
  taskBase,
} from "../../panel/scenarios/scenario-context.ts";
import { begin, Timeline } from "../../panel/scenarios/timeline.ts";
import { planAt } from "../plan.ts";

export const STORY_THREAD = "showcase-thread";
export const STORY_REPOSITORY = "/demo/acme-api";
const startedAt = "2026-12-24T09:00:00.000Z";

type CodexRowIcon = "mcp" | "extension" | "edit" | "terminal";

export type CodexItem =
  | { kind: "user" | "prose"; text: string }
  | { kind: "row"; icon: CodexRowIcon; text: string }
  /** An app Codex opens from a tool result, inline first. */
  | { kind: "app"; name: string };

export const PROMPT = "Ask Claude to review the login fix.";
const FOLLOW_UP = "Check the refresh tokens too.";

/** Codex's chat, in the order its items appear. */
export const chat: CodexItem[] = [
  { kind: "user", text: PROMPT },
  { kind: "prose", text: "I'll ask Claude for a review." },
  { kind: "row", icon: "mcp", text: "MCP start_task on subx" },
  { kind: "app", name: "Subagent Platform for Codex" },
  { kind: "row", icon: "extension", text: "Read Claude's review" },
  {
    kind: "prose",
    text: "The login fix is good. I'll ask Claude to check the refresh tokens too.",
  },
  { kind: "row", icon: "mcp", text: "MCP send_message on subx" },
  { kind: "row", icon: "extension", text: "Read Claude's reply" },
  { kind: "row", icon: "edit", text: "Edited refresh.ts" },
  { kind: "row", icon: "terminal", text: "Ran npm test" },
  {
    kind: "prose",
    text: "Claude found the same bug in the refresh tokens, so I fixed that too. All 49 tests pass.",
  },
];

/** Where the task is, and how much of its reply has streamed, from 0 to 1. */
export type Moment = { step: number; streamed?: number };

/** The task's steps, in order. */
export const STEP = {
  reading: 0,
  checking: 1,
  testing: 2,
  reviewed: 3,
  following: 4,
  done: 5,
};

const plan = ["Read the diff", "Check the token logic", "Check the test"];

const review =
  "The fix is right. `isExpired` no longer reads the clock itself, and the test passes a fixed time.";

const followUpReview =
  "**Refresh tokens have the same bug.** `refresh.ts:31` still reads the clock, so its test could fail the same way.";

const storyTask: Task = {
  ...taskBase,
  id: "showcase-login-review",
  title: "Review the login fix",
  description:
    "Review the login fix in the working tree. `isExpired` now takes the time as an argument. Don't edit files.",
  worker_profile: "reviewer",
  // A read-only profile starts in plan mode.
  provider_options: {
    claude: {
      ...settingOptions().claude,
      permission_mode: "plan",
      permission_source: "profile",
    },
  },
  model: "claude-opus-5-6",
  reasoning_effort: "medium",
  created_by: "parent",
  conversation_id: STORY_THREAD,
  repository: STORY_REPOSITORY,
  workspace_strategy: "current_repo",
  status: "running",
  created_at: startedAt,
  updated_at: startedAt,
};

/**
 * Adds a turn's reply: the start of its stream, then the stored message and the
 * turn's end once it has all streamed.
 */
function addReply(
  t: Timeline,
  turn: number,
  text: string,
  streamed: number,
): Draft | undefined {
  const id = `msg_showcase_${turn}`;
  t.streamed([text.slice(0, 1)], id);

  if (streamed < 1) {
    return {
      message_id: id,
      text: text.slice(0, Math.max(1, Math.ceil(text.length * streamed))),
    };
  }

  t.stream({ type: "content_block_stop", index: 0 })
    .stream({ type: "message_stop" })
    .say(text, id)
    .finish(text, turn, { duration_ms: 21_000, total_cost_usd: 0.11 });

  return undefined;
}

function addReview(t: Timeline, { step, streamed = 1 }: Moment) {
  const planned = (current: number) =>
    t.add("agent.plan", { steps: planAt(plan, current) });

  begin(t, ["Read", "Grep"]);
  planned(0);
  t.say("Reading the diff and its callers.");
  const reading = t.toolStart("Read", { file_path: "src/auth/token.ts" });
  if (step < STEP.checking) return undefined;

  t.toolDone(reading, "3\texport function isExpired(token, now) {");
  planned(1);
  const checking = t.toolStart("Grep", { pattern: "isExpired", path: "src" });
  if (step < STEP.testing) return undefined;

  t.toolDone(checking, "src/auth/login.ts:12\nsrc/auth/refresh.ts:31");
  planned(2);
  const testing = t.toolStart("Read", { file_path: "tests/login.test.ts" });
  if (step < STEP.reviewed) return undefined;

  t.toolDone(testing, "6\t  expect(isExpired(token, NOW)).toBe(true);");
  planned(plan.length);

  return addReply(t, 1, review, step === STEP.reviewed ? streamed : 1);
}

function addFollowUp(t: Timeline, { step, streamed = 1 }: Moment) {
  t.add(
    "task.instruction",
    {
      message_id: "msg_showcase_follow_up",
      message: FOLLOW_UP,
      from: "parent",
      delivery: "queue",
    },
    9000,
  )
    .add("task.queued", {}, 100)
    .add("task.started", { turn: 2 }, 300);

  const reading = t.toolStart("Read", { file_path: "src/auth/refresh.ts" });
  if (step < STEP.done) return undefined;
  t.toolDone(reading, "31\t  return token.exp <= Date.now() / 1000;");

  return addReply(t, 2, followUpReview, streamed);
}

/** The task, events and clock at a moment. */
export function storyAt(moment: Moment) {
  const { step } = moment;
  const t = new Timeline(storyTask.id, startedAt, 1);
  let draft = addReview(t, moment);
  if (step >= STEP.following) draft = addFollowUp(t, moment);

  const running =
    step < STEP.reviewed || step === STEP.following || draft !== undefined;

  const task: Task = {
    ...storyTask,
    status: running ? "running" : "completed",
    turn: step < STEP.following ? 1 : 2,
    run_started_at:
      t.events.findLast((e) => e.type === "task.started")?.timestamp ??
      startedAt,
    updated_at: t.end,
    ...(step < STEP.reviewed && { plan: { steps: planAt(plan, step) } }),
  };

  // The panel's clock: a few seconds after the latest event.
  return { task, events: t.events, draft, now: Date.parse(t.end) + 4000 };
}
