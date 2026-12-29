import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

import { contentText } from "../../../../core/shared/providers/activity/content-text.ts";
import type { ActivityPresentation } from "../../../../core/shared/providers/activity/types.ts";
import { compactionCounts } from "../../../../core/shared/tasks/compaction.ts";
import { formatCount, scalarText } from "../../../../core/shared/text.ts";
import { decodeClaudeRateLimitWindowInfo } from "../../shared/events.ts";
import { claudeRateLimitWindows } from "../../shared/rate-limit-windows.ts";
import { contentBlocks, record as object, toolBlocksOnly } from "./content.ts";
import { sdkTitles } from "./sdk-message-coverage.ts";
import { claudeStreamPresentation } from "./stream-presentation.ts";
import {
  informational,
  informationalTitle,
  sessionWritesLostSummary,
} from "./system-notices.ts";

export { decodeClaudeActivityContent } from "./content.ts";

const string = (v: unknown) => (typeof v === "string" ? v : undefined);

type ActivityEvent = { type: string; data: object; rawResponse?: SDKMessage };

type Fields = Record<string, unknown>;

function activityFailed(type: string, key: string, d: Fields) {
  return (
    d.error === true ||
    d.is_error === true ||
    d.outcome === "error" ||
    d.compact_result === "failed" ||
    d.status === "failed" ||
    object(d.patch).status === "failed" ||
    ["task.failed", "permission_denied", "mirror_error"].includes(key) ||
    (typeof d.error === "string" && !!d.error && key !== "api_retry") ||
    (type === "agent.completed" &&
      typeof d.subtype === "string" &&
      d.subtype !== "success")
  );
}

const quiet = new Set([
  "agent.started",
  "agent.turn_started",
  "task.started",
  "task.queued",
  "task.continued",
  "init",
  "status",
  "session_state_changed",
  "api_retry",
  "auth_status",
  "rate_limit_event",
  "compact_boundary",
  "files_persisted",
  "plugin_install",
  "elicitation_complete",
]);

const thinking = new Set([
  "thinking_tokens",
  "thinking.tokens",
  "agent.thinking_tokens",
]);

/**
 * Names a compaction, with how it started and the context size before and
 * after it. Claude Code's `pre_tokens` counts the whole context, while its
 * `post_tokens` counts only the summary, so the size after comes from the
 * provider's measurement. Without one, the summary's size is named as such.
 */
function compactionTitle(raw: SDKMessage | undefined, after: unknown) {
  const metadata =
    raw?.type === "system" && raw.subtype === "compact_boundary"
      ? raw.compact_metadata
      : undefined;

  const title =
    metadata?.trigger === "auto"
      ? "Context compacted automatically"
      : "Context compacted";

  if (!metadata) return title;

  if (typeof after === "number") {
    return `${title} · ${compactionCounts(metadata.pre_tokens, after)}`;
  }

  const before = formatCount(metadata.pre_tokens);
  if (metadata.post_tokens === undefined) return `${title} · ${before} tokens`;

  return `${title} · ${before} tokens → ${formatCount(metadata.post_tokens)} summary`;
}

function statusTitle(key: string, d: Fields) {
  if (thinking.has(key)) return "Thinking…";
  if (key === "informational") return scalarText(d.content);
  if (key === "tool_progress") return `Running ${scalarText(d.tool_name)} hook`;

  if (key === "status") {
    if (d.compact_result === "failed") return "Context compaction failed";
    if (d.compact_result === "success") return "Compaction finished";
    if (d.status === "compacting") return "Compacting context";
    if (d.status === "requesting") return "Requesting";
  }

  if (key === "api_retry") {
    return `Retrying request${typeof d.attempt === "number" ? ` · attempt ${d.attempt}` : ""}`;
  }

  if (key === "auth_status") {
    return d.isAuthenticating
      ? "Connecting to Claude"
      : "Authentication updated";
  }

  if (key === "files_persisted") return "Files saved";
  if (key === "plugin_install") return "Updating plugins";
  if (key === "task.queued") return "Queued";
  if (key === "task.started") return "Task started";
  if (key === "task.continued") return "Task continued";
  if (["agent.started", "init"].includes(key)) return "Claude connected";

  return "Working";
}

/** Keep the live status text and state together for events that report both. */
function activityStatus(
  key: string,
  d: Fields,
  raw: SDKMessage | undefined,
  title: string | undefined,
): ActivityPresentation {
  if (key === "compact_boundary") return { statusTitle: title };

  if (key === "session_state_changed") {
    if (d.state === "requires_action") {
      return { statusTitle: "Needs input", statusState: "info" };
    }

    if (d.state === "idle") {
      return { statusTitle: "Turn finished", statusState: "completed" };
    }
  }

  if (key === "rate_limit_event") {
    const info =
      raw?.type === "rate_limit_event"
        ? raw.rate_limit_info
        : decodeClaudeRateLimitWindowInfo(d.rate_limit_info);

    const windows = info && claudeRateLimitWindows(info);

    return {
      ...(info?.status === "rejected"
        ? { statusTitle: "Waiting for rate limit reset", statusState: "info" }
        : { statusTitle: "Rate limit updated" }),
      ...(windows?.length ? { rateLimitWindows: windows } : {}),
    };
  }

  return { statusTitle: statusTitle(key, d) };
}

function hasThinkingContent(d: Fields, raw: SDKMessage | undefined) {
  const hasThinkingBlock = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(hasThinkingBlock);
    const block = object(value);

    return (
      block.type === "thinking" ||
      block.type === "thinking_delta" ||
      (Array.isArray(block.content) && hasThinkingBlock(block.content))
    );
  };

  const rawMessage = object(object(raw).message ?? d.message);

  return hasThinkingBlock(d.content) || hasThinkingBlock(rawMessage.content);
}

function failureSummary(d: Fields) {
  const textOutput = contentText(d.content);

  return [
    d.compact_error,
    d.error,
    object(d.patch).error,
    d.message,
    d.stderr,
    d.output,
    textOutput,
    Array.isArray(d.errors) ? d.errors.map(String).join("; ") : undefined,
  ].find(
    (value): value is string =>
      typeof value === "string" && value.trim().length > 0,
  );
}

/** Labels an SDK activity event, or a transcript content row. */
function activityTitle(
  type: string,
  key: string,
  d: Fields,
  raw: SDKMessage | undefined,
) {
  if (key === "compact_boundary") {
    return compactionTitle(raw, d.context_tokens_after);
  }

  if (key === "informational") return informationalTitle(raw);

  if (type === "claude.activity") {
    return (
      sdkTitles[key] ??
      key.charAt(0).toUpperCase() + key.slice(1).replace(/[_.]/g, " ")
    );
  }

  if (type === "agent.content") {
    return d.role === "user" ? "User content" : "Claude content";
  }

  return undefined;
}

/** Find the SDK operation a progress event belongs to. */
function operationFor(
  key: string,
  data: Record<string, unknown>,
  hookHeartbeat: boolean,
) {
  const toolId =
    key === "tool_progress" && !hookHeartbeat && string(data.tool_use_id);

  if (toolId) {
    return { id: "tool:" + toolId, kind: "tool" as const, title: "Tool" };
  }

  if (key.startsWith("hook_") && data.hook_id) {
    return {
      id: "hook:" + scalarText(data.hook_id),
      kind: "operation" as const,
      title: "Hook · " + scalarText(data.hook_name, "Hook"),
    };
  }

  if (key.startsWith("task_") && data.task_id) {
    return {
      id: "background:" + scalarText(data.task_id),
      kind: "operation" as const,
      title: "Background task",
    };
  }

  return undefined;
}

function activityOperation(key: string, d: Fields, hookHeartbeat: boolean) {
  const operation = operationFor(key, d, hookHeartbeat);
  if (!operation) return;
  const patch = object(d.patch);
  const status = String(d.status ?? patch.status);

  return {
    ...operation,
    summary: string(d.description ?? d.summary ?? patch.description),
    started: key === "hook_started" || key === "task_started",
    completed:
      key === "hook_response" ||
      key === "task_notification" ||
      ["completed", "stopped"].includes(status),
    stopped:
      d.outcome === "cancelled" || ["stopped", "killed"].includes(status),
  };
}

function activitySummary(
  key: string,
  d: Fields,
  raw: SDKMessage | undefined,
  failed: boolean,
  response: boolean,
) {
  const payload = string(
    d.text ?? d.summary ?? d.description ?? d.message ?? d.error ?? d.result,
  );

  const summary =
    (failed ? failureSummary(d) : undefined) ??
    string(d.compact_error) ??
    payload ??
    (["local_command_output", "informational"].includes(key)
      ? string(d.content)
      : undefined) ??
    (key === "session_writes_lost"
      ? sessionWritesLostSummary(raw)
      : undefined) ??
    (Array.isArray(d.errors) ? d.errors.map(String).join("; ") : undefined);

  // Activity falls back to the payload, so leave out a summary that repeats it.
  if (response) return { summary, summaryIsResponse: true };

  return failed || summary !== payload ? { summary } : {};
}

const isMessageRole = (value: unknown) =>
  value === "assistant" || value === "user";

/** Identify a message and keep the transcript body when it has no separate rows. */
function messageFields(
  activity: boolean,
  d: Fields,
  raw: SDKMessage | undefined,
): ActivityPresentation {
  const fields: ActivityPresentation = {
    messageId: string(
      (raw?.type === "assistant" ? raw.message.id : undefined) ??
        raw?.uuid ??
        d.message_id,
    ),
    hasThinking: hasThinkingContent(d, raw),
  };

  if (!activity || !isMessageRole(d.type)) return fields;

  const native =
    raw?.type === "assistant" || raw?.type === "user" ? raw : undefined;

  const message = object(d.message);
  const role = native?.type ?? message.role;

  const content = contentBlocks(
    native ? native.message.content : (message.content ?? d.content),
  );

  fields.body = {
    role: isMessageRole(role) ? role : d.type,
    ...(content && { content }),
    ...(typeof d.error === "boolean" || typeof d.error === "string"
      ? { error: d.error }
      : {}),
  };

  return fields;
}

/** Claude SDK details are translated at the provider boundary. */
export function claudeActivityPresentation({
  type,
  data,
  rawResponse: raw,
}: ActivityEvent): ActivityPresentation {
  const d = object(data);
  const activity = type === "claude.activity";
  const key = activity ? String(d.subtype ?? d.type) : type;
  const level = informational(raw)?.level;

  // A hook heartbeat gets a new ID each time and cannot join an operation.
  const heartbeat =
    key === "tool_progress" && !!string(d.tool_use_id)?.startsWith("hook-");

  const isQuiet =
    quiet.has(key) ||
    heartbeat ||
    level === "info" ||
    (activity && toolBlocksOnly(raw));

  const failed = activityFailed(type, key, d);
  const title = activityTitle(type, key, d, raw);
  const isThinking = thinking.has(key);

  const presentation: ActivityPresentation = {
    kind: key,
    quiet: isQuiet,
    failed,
    title,
    thinking: isThinking,
    liveStatus:
      isThinking ||
      [
        "status",
        "api_retry",
        "session_state_changed",
        "rate_limit_event",
      ].includes(key),
    ...activitySummary(key, d, raw, failed, activity && d.type === "result"),
    ...(isQuiet || isThinking
      ? activityStatus(key, d, raw, title)
      : { statusTitle: undefined }),
    ...messageFields(activity, d, raw),
  };

  if (key === "session_writes_lost" || level === "warning") {
    presentation.warning = true;
  }

  const operation = activityOperation(key, d, heartbeat);
  if (operation) presentation.operation = operation;

  if (key === "stream_event") {
    presentation.stream = claudeStreamPresentation(d, raw);
  }

  return presentation;
}
