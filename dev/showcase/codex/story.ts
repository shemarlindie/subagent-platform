// Codex and Claude work out why so many shoes are being returned.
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

export const PROMPT = "Brainstorm with Claude before we build anything.";

export const GO_AHEAD = "Much simpler. Go ahead.";

/** Codex's chat, in the order the demo reveals the items. */
export const chat: CodexItem[] = [
  {
    kind: "user",
    text: "Look through last month’s returns. Why are so many shoes coming back?",
  },
  {
    kind: "prose",
    text: "Most were too small. I’d add a size guide to every shoe page.",
  },
  { kind: "user", text: PROMPT },
  { kind: "prose", text: "I’ll see what Claude thinks." },
  { kind: "row", icon: "mcp", text: "MCP start_task on subx" },
  { kind: "app" },
  { kind: "row", icon: "extension", text: "Read Claude’s findings" },
  {
    kind: "prose",
    text: "Claude spotted something I missed. I checked the sales, and that boot comes back five times as often as our other shoes.",
  },
  {
    kind: "prose",
    text: "We can skip the size guide and add a tip to that one page.",
  },
  { kind: "row", icon: "mcp", text: "MCP send_message on subx" },
  { kind: "row", icon: "extension", text: "Read Claude’s reply" },
  {
    kind: "prose",
    text: "Here’s the plan. Next to the Trail Boot’s size picker, we’ll say “Runs small. Order half a size up.”",
  },
  { kind: "user", text: GO_AHEAD },
];

/** The research and follow-up, in order. */
export const STEP = { research: 0, finding: 1, followUp: 2, suggestion: 3 };

const finding =
  "It’s mostly **one boot**.\n\nThe Trail Boot makes up 40 of the 52 “too small” returns. No other shoe has more than two.";

const followUpMessage = "What if we tell people to order a size up?";

const suggestion =
  "Half a size is enough. Most people who swapped for a half size up kept that pair. I’d put the tip **next to the size picker**.";

const storyTask: Task = {
  ...taskBase,
  id: "showcase-shoe-returns",
  title: "Look into shoe returns",
  worker_profile: "researcher",
  description:
    "Can you look through last month’s returns and suggest what we should do?",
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

  if (step >= STEP.finding) {
    draft = addReply(t, 1, finding, second ? 1 : streamed);
  }

  if (second) followUp(t, followUpMessage);
  if (step === STEP.suggestion) draft = addReply(t, 2, suggestion, streamed);

  const done = (step === STEP.finding || step === STEP.suggestion) && !draft;

  const task: Task = {
    ...storyTask,
    status: done ? "completed" : "running",
    turn: second ? 2 : 1,
    run_started_at: turnStartedAt(t),
    updated_at: t.end,
  };

  return { task, events: t.events, draft, now: Date.parse(t.end) + 4000 };
}
