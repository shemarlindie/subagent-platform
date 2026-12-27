// Codex and Claude design a signup flow around guest projects.
import type { Draft } from "../../../src/core/shared/tasks/conversation/drafts.ts";
import type { Task } from "../../../src/core/shared/tasks/model.ts";
import {
  settingOptions,
  taskBase,
} from "../../panel/scenarios/scenario-context.ts";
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
  | { kind: "app"; name: string };

export const PROMPT = "Brainstorm with Claude on how to simplify signup.";

const FOLLOW_UP = "What if they want to keep working on another device?";
export const ANSWER = "Save on this device";
const question = "How should guests keep their work after closing the tab?";

const request: NonNullable<Task["pending_input"]> = {
  id: "showcase-guest-storage",
  tool: "AskUserQuestion",
  kind: "question",
  input: {
    questions: [
      {
        question,
        header: "Guest projects",
        multiSelect: false,
        options: [{ label: ANSWER }, { label: "Ask them to sign up first" }],
      },
    ],
  },
};

/** Codex's chat, in the order its items appear. */
export const chat: CodexItem[] = [
  { kind: "user", text: PROMPT },
  {
    kind: "prose",
    text: "What if people could start a project as guests? I'll run that by Claude.",
  },
  { kind: "row", icon: "mcp", text: "MCP start_task on subx" },
  { kind: "app", name: "Subagent Platform for Codex" },
  { kind: "row", icon: "extension", text: "Read Claude's question" },
  {
    kind: "prose",
    text: "I'd save drafts locally so guests can come back tomorrow.",
  },
  { kind: "row", icon: "mcp", text: "MCP submit_input on subx" },
  { kind: "row", icon: "extension", text: "Read Claude's idea" },
  { kind: "row", icon: "mcp", text: "MCP send_message on subx" },
  { kind: "row", icon: "extension", text: "Read Claude's reply" },
  {
    kind: "prose",
    text: "Let guests start right away. Autosave on this device and offer signup when they want to share or sync.",
  },
];

/** The task's steps, in order. */
export const STEP = {
  idea: 0,
  question: 1,
  answered: 2,
  sharing: 3,
  followUp: 4,
  sync: 5,
};

const sharing = "Sharing could be our first natural signup prompt.";

const sync =
  "Let them sign up to sync. Keep the local copy until the upload succeeds.";

const storyTask: Task = {
  ...taskBase,
  id: "showcase-signup",
  title: "Simplify signup",
  description: "What if people could start a project without signing up?",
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

/** The task, events and clock at a moment. */
export function storyAt({ step, streamed = 1 }: Moment) {
  const t = new Timeline(storyTask.id, startedAt, 1);
  begin(t, ["AskUserQuestion"]);
  const second = step >= STEP.followUp;
  let draft: Draft | undefined;

  if (step >= STEP.question) t.add("agent.input_required", { request });

  if (step >= STEP.answered) {
    t.add("agent.input_decision", {
      request_id: request.id,
      approved: true,
      authority: "parent",
      answers: { [question]: ANSWER },
    }).add("agent.input_submitted", { approved: true }, 200);
  }

  if (step >= STEP.sharing) {
    draft = addReply(t, 1, sharing, second ? 1 : streamed);
  }

  if (second) followUp(t, FOLLOW_UP);
  if (step === STEP.sync) draft = addReply(t, 2, sync, streamed);

  const done = (step === STEP.sharing || step === STEP.sync) && !draft;

  const task: Task = {
    ...storyTask,
    status: done ? "completed" : "running",
    ...(step === STEP.question && {
      status: "waiting",
      waiting_reason: "waiting_for_user",
      pending_input: request,
    }),
    turn: second ? 2 : 1,
    run_started_at: turnStartedAt(t),
    updated_at: t.end,
  };

  return { task, events: t.events, draft, now: Date.parse(t.end) + 4000 };
}
