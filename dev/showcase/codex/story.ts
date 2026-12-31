// Codex asks Claude for an independent review of checkout.
import type { Draft } from "../../../src/core/shared/tasks/conversation/drafts.ts";
import type { Task } from "../../../src/core/shared/tasks/model.ts";
import { taskBase } from "../../panel/scenarios/scenario-context.ts";
import { begin, Timeline } from "../../panel/scenarios/timeline.ts";
import {
  followUp,
  STORY_REPOSITORY,
  turnStartedAt,
  type Moment,
} from "../story.ts";

export const STORY_THREAD = "showcase-thread";
const startedAt = "2026-12-24T09:00:00.000Z";

type CodexRowIcon = "mcp" | "extension";

export type CodexItem =
  | { kind: "user" | "prose"; text: string }
  | { kind: "row"; icon: CodexRowIcon; text: string }
  /** An app Codex opens from a tool result, inline first. */
  | { kind: "app" };

export const PROMPT =
  "Have Claude review the changes and work through any issues together.";

export const PUSH = "Yep, looks good. Push it.";

/** Codex's chat, in the order the demo reveals the items. */
export const chat: CodexItem[] = [
  {
    kind: "user",
    text: "Can you make it clearer when a payment is processing?",
  },
  {
    kind: "prose",
    text: "The Pay button now says “Processing…” until the receipt loads. All checkout tests pass.",
  },
  { kind: "user", text: PROMPT },
  { kind: "prose", text: "I’ll ask Claude to review the changes." },
  { kind: "row", icon: "mcp", text: "MCP start_task on subx" },
  { kind: "app" },
  { kind: "row", icon: "extension", text: "Read Claude’s review" },
  {
    kind: "prose",
    text: "Claude caught something I missed. I tried it in the sandbox and got two charges for one order.",
  },
  {
    kind: "prose",
    text: "I fixed it on the server. If the order is already paid, we return the original receipt.",
  },
  { kind: "row", icon: "mcp", text: "MCP send_message on subx" },
  { kind: "row", icon: "extension", text: "Read Claude’s reply" },
  {
    kind: "prose",
    text: "I added a test for that case. All checkout tests pass.",
  },
  { kind: "user", text: PUSH },
];

/** The review and follow-up, in order. */
export const STEP = { review: 0, findings: 1, followUp: 2, approved: 3 };

const findings =
  "I found a way to **get charged twice**.\n\nRefresh before the receipt loads and the Pay button comes back, even if the payment went through.";

const followUpMessage = "I’ve updated the code. Can you take another look?";

const approved =
  "A retry now returns the receipt without charging again. New orders still go through. **Good to push.**";

const storyTask: Task = {
  ...taskBase,
  id: "showcase-checkout-review",
  title: "Review the checkout changes",
  worker_profile: "reviewer",
  description: "Can you review the checkout changes before we ship?",
  // A read-only profile starts in plan mode.
  provider_options: {
    claude: {
      ...taskBase.provider_options.claude,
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

/** The task, events and clock at a moment. */
export function storyAt({ step, streamed = 1 }: Moment) {
  const t = new Timeline(storyTask.id, startedAt, 1);
  begin(t, ["Read"]);
  const second = step >= STEP.followUp;
  let draft: Draft | undefined;

  if (step >= STEP.findings) {
    draft = addReply(t, 1, findings, second ? 1 : streamed);
  }

  if (second) followUp(t, followUpMessage);
  if (step === STEP.approved) draft = addReply(t, 2, approved, streamed);

  const done = (step === STEP.findings || step === STEP.approved) && !draft;

  const task: Task = {
    ...storyTask,
    status: done ? "completed" : "running",
    turn: second ? 2 : 1,
    run_started_at: turnStartedAt(t),
    updated_at: t.end,
  };

  return { task, events: t.events, draft, now: Date.parse(t.end) + 4000 };
}
