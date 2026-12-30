import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

export type FixtureStreamFrame = Extract<
  SDKMessage,
  { type: "stream_event" }
>["event"]["type"];

const sdkStreamFrames: Record<FixtureStreamFrame, true> = {
  message_start: true,
  content_block_start: true,
  content_block_delta: true,
  content_block_stop: true,
  message_delta: true,
  message_stop: true,
};

export const fixtureStreamFrameTypes = Object.keys(
  sdkStreamFrames,
) as FixtureStreamFrame[];

interface FixtureActivityScenario {
  type: string;
  fields: Record<string, unknown>;
}

interface FixtureStreamScenario {
  frame: FixtureStreamFrame;
  fields: Record<string, unknown>;
}

export interface FixtureContentScenario {
  role: "user" | "assistant";
  kind: string;
  outcome?: string;
  name?: string;
  fields?: Record<string, unknown>;
}

export interface FixtureScenarios {
  questionCount: number;
  questionForm: boolean;
  replyLines: number;
  replyPaceMs: number;
  permissionTools: string[];
  assistantErrors: string[];
  toolNames: string[];
  toolErrorNames: string[];
  content: FixtureContentScenario[];
  thinking: boolean;
  subagentCount: number;
  subagentOutcome: string;
  change: boolean;
  slow: boolean;
  late: boolean;
  waitMs?: number;
  /** A plan of this many steps, which advances every `pace` ms. */
  plan?: { steps: number; paceMs: number };
  /** A wrap-up, with an ask and reply buttons when `ask` is set. */
  wrapUp?: { ask: boolean; blocked: boolean };
  costUsd?: number;
  completionSubtype?: string;
  completionIsError: boolean;
  failStage?: string;
  /** Whether the next continuation finds the session missing or unreadable. */
  sessionState?: "invalid" | "unreadable";
  streamLifecycle: boolean;
  activities: FixtureActivityScenario[];
  streams: FixtureStreamScenario[];
}

const defaultScenarios = (replyPaceMs = 2): FixtureScenarios => ({
  questionCount: 0,
  questionForm: false,
  replyLines: 0,
  replyPaceMs,
  permissionTools: [],
  assistantErrors: [],
  toolNames: [],
  toolErrorNames: [],
  content: [],
  thinking: false,
  subagentCount: 0,
  subagentOutcome: "success",
  change: false,
  slow: false,
  late: false,
  completionIsError: false,
  streamLifecycle: false,
  activities: [],
  streams: [],
});

function parseValue(value: string): unknown {
  let decoded = value;

  try {
    decoded = decodeURIComponent(value);
  } catch {}

  if (decoded === "true") return true;
  if (decoded === "false") return false;
  if (decoded === "null") return null;

  const number = Number(decoded);
  if (decoded.trim() && Number.isFinite(number)) return number;

  if (decoded.startsWith("{") || decoded.startsWith("[")) {
    try {
      return JSON.parse(decoded);
    } catch {}
  }

  return decoded;
}

function parseFields(value: string) {
  const fields: Record<string, unknown> = {};
  const expression = /(?:^|\s)([A-Za-z][A-Za-z0-9_.-]*)=([^\s]+)/g;

  for (const match of value.matchAll(expression)) {
    // Neither group is optional, so every match has both.
    const [, key = "", raw = ""] = match;

    if (["__proto__", "prototype", "constructor"].includes(key)) continue;
    fields[key] = parseValue(raw);
  }

  return fields;
}

/** Read a parsed scenario field as text for prompts and stream events. */
export function field(fields: Record<string, unknown>, key: string) {
  const value = fields[key];

  if (value === undefined) return undefined;
  if (typeof value === "string") return value;

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  return JSON.stringify(value);
}

function scenarioCount(fields: Record<string, unknown>) {
  const count = Number(field(fields, "count"));

  return Number.isSafeInteger(count) ? Math.max(1, Math.min(count, 5)) : 1;
}

export function safeToolName(value: string | undefined, fallback: string) {
  return value && /^[A-Za-z][A-Za-z0-9_-]{0,49}$/.test(value)
    ? value
    : fallback;
}

/** Collect the SDK payloads for the fixture worker to emit. */
function addSdkScenario(
  scenarios: FixtureScenarios,
  kind: string,
  args: Record<string, unknown>,
) {
  if (kind === "content") {
    const fields = Object.fromEntries(
      Object.entries(args).filter(
        ([key]) => !["role", "type", "outcome", "name"].includes(key),
      ),
    );

    scenarios.content.push({
      role: field(args, "role") === "user" ? "user" : "assistant",
      kind: field(args, "type") ?? "text",
      outcome: field(args, "outcome"),
      name: field(args, "name"),
      ...(Object.keys(fields).length ? { fields } : {}),
    });
  } else if (kind === "thinking") {
    scenarios.thinking = true;
  } else if (kind === "completion") {
    scenarios.completionSubtype =
      field(args, "subtype") ?? "error_during_execution";

    scenarios.completionIsError =
      field(args, "is_error") === "true" || field(args, "outcome") === "error";
  } else if (kind === "activity") {
    const type = field(args, "type");

    if (type && /^[A-Za-z][A-Za-z0-9_.-]{0,99}$/.test(type)) {
      const { type: _type, ...fields } = args;
      scenarios.activities.push({ type, fields });
    }
  } else if (kind === "stream") {
    const frame = field(args, "frame") ?? "content_block_delta";

    if (Object.keys(args).length === 0) {
      scenarios.streamLifecycle = true;
    } else if (fixtureStreamFrameTypes.includes(frame as FixtureStreamFrame)) {
      const { frame: _frame, ...fields } = args;
      scenarios.streams.push({ frame: frame as FixtureStreamFrame, fields });
    }
  } else if (kind === "assistant-error") {
    scenarios.assistantErrors.push(field(args, "type") ?? "unknown");
  }
}

function replyLimit(value: number, current: number) {
  return Number.isSafeInteger(value) && value >= 0
    ? Math.min(value, 200)
    : current;
}

/** Apply controls for a turn's timing, failure, cost and continuation. */
function setTurnOption(
  scenarios: FixtureScenarios,
  kind: string,
  args: Record<string, unknown>,
) {
  if (kind === "reply") {
    const lines = Number(field(args, "lines") ?? 0);
    const pace = Number(field(args, "pace") ?? scenarios.replyPaceMs);

    scenarios.replyLines = replyLimit(lines, scenarios.replyLines);
    scenarios.replyPaceMs = replyLimit(pace, scenarios.replyPaceMs);
  } else if (kind === "fail") {
    scenarios.failStage = field(args, "stage") ?? "complete";
  } else if (kind === "slow") {
    scenarios.slow = true;
  } else if (kind === "late") {
    scenarios.late = true;
  } else if (kind === "session") {
    const state = field(args, "state");

    if (state === "invalid" || state === "unreadable") {
      scenarios.sessionState = state;
    }
  } else if (kind === "wait") {
    const value = Number(field(args, "ms") ?? 0);

    if (Number.isSafeInteger(value) && value >= 0) {
      scenarios.waitMs = Math.min(value, 60_000);
    }
  } else if (kind === "cost") {
    const value = Number(field(args, "usd") ?? 0);

    if (Number.isFinite(value) && value >= 0) {
      scenarios.costUsd = Math.min(value, 1_000_000);
    }
  } else {
    addSdkScenario(scenarios, kind, args);
  }
}

function readPlan(args: Record<string, unknown>) {
  const steps = Number(field(args, "steps") ?? 4);
  const pace = Number(field(args, "pace") ?? 1000);

  if (Number.isSafeInteger(steps) && Number.isSafeInteger(pace)) {
    return {
      steps: Math.max(1, Math.min(steps, 30)),
      paceMs: Math.max(0, Math.min(pace, 10_000)),
    };
  }

  return undefined;
}

function toolNames(args: Record<string, unknown>, key: "name" | "tool") {
  const name = safeToolName(field(args, key), key === "tool" ? "Bash" : "Read");

  return Array.from({ length: scenarioCount(args) }, () => name);
}

/** Expand compact wait and cost markers before reading their fields. */
function* markersIn(prompt: string) {
  const markers = prompt.matchAll(/\[fixture:([^\]]+)\]/gi);

  for (const match of markers) {
    // The group isn't optional, so every marker has it.
    const [, marker = ""] = match;
    const [head, ...rest] = marker.trim().split(/\s+/);

    // A blank marker names no scenario.
    if (!head) continue;
    let kind = head;
    const args = parseFields(rest.join(" "));

    // Preserve the original compact forms while supporting named arguments.
    if (/^wait=/.test(head)) {
      kind = "wait";
      args.ms = parseValue(head.slice("wait=".length));
    } else if (/^cost=/.test(head)) {
      kind = "cost";
      args.usd = parseValue(head.slice("cost=".length));
    }

    yield { kind, args };
  }
}

/** Parse explicit scenario keys while preserving the original short test markers. */
export function readScenarios(
  prompt: string,
  replyPaceMs?: number,
): FixtureScenarios {
  const scenarios = defaultScenarios(replyPaceMs);

  for (const { kind, args } of markersIn(prompt)) {
    if (kind === "question" || kind === "input") {
      scenarios.questionCount += scenarioCount(args);
    } else if (kind === "question-form") {
      scenarios.questionForm = true;
    } else if (kind === "permission") {
      scenarios.permissionTools.push(...toolNames(args, "tool"));
    } else if (kind === "tool-error") {
      scenarios.toolErrorNames.push(...toolNames(args, "name"));
    } else if (kind === "tool") {
      scenarios.toolNames.push(...toolNames(args, "name"));
    } else if (kind === "subagent") {
      scenarios.subagentCount = Math.min(scenarioCount(args), 4);
      scenarios.subagentOutcome = field(args, "outcome") ?? "success";
    } else if (kind === "change") {
      scenarios.change = true;
    } else if (kind === "plan") {
      const plan = readPlan(args);
      if (plan) scenarios.plan = plan;
    } else if (kind === "wrap-up") {
      scenarios.wrapUp = {
        ask: args.ask === true,
        blocked: args.blocked === true,
      };
    } else {
      setTurnOption(scenarios, kind, args);
    }
  }

  // Existing tests and demo instructions can continue using these concise keys.
  if (prompt.includes("[input]")) {
    scenarios.questionCount = Math.max(scenarios.questionCount, 1);
  }

  if (prompt.includes("[fail]")) scenarios.failStage ??= "complete";
  scenarios.slow ||= prompt.includes("[slow]");
  scenarios.late ||= prompt.includes("[late]");

  return scenarios;
}
