import { rowStatus } from "../../../../core/shared/tasks/task-status.ts";
import type { Task } from "../../../app/state/types.ts";
import { fileName } from "../../file-preview/file-format.ts";
import { openAsk } from "../chat/chat-model.ts";
import { pendingQuestions } from "./selectors.ts";
import { statusTone } from "./task-status.ts";

export type PermissionAction = {
  text: string;
  target?: string;
};

type Decision = "Approved" | "Denied";

type Request = NonNullable<Task["pending_input"]>;

const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

/** File tools whose name isn't the verb a reader expects. */
const FILE_VERBS: Partial<Record<string, string>> = {
  MultiEdit: "Edit",
  NotebookEdit: "Edit",
};

const networkHost = (value: unknown) =>
  value && typeof value === "object" && "host" in value
    ? text(value.host)
    : undefined;

/** A Claude MCP tool's own name, without the `mcp__server__` prefix. */
const mcpToolName = (tool: string) =>
  tool.startsWith("mcp__") ? tool.split("__").slice(2).join("__") : undefined;

/** The same action in a pending question and its confirmation. */
export function permissionAction(
  { tool, input, presentation }: Request,
  decision?: Decision,
): PermissionAction {
  // An MCP tool's arguments can themselves include a command or file path.
  const mcpTool =
    tool === "Codex MCP tool" ? text(input.tool) : mcpToolName(tool);

  if (mcpTool) {
    return {
      text: decision ? `${decision} tool call` : "Run",
      target: mcpTool,
    };
  }

  const command = text(input.command);
  if (command) return { text: decision ?? "Run", target: command };

  const host = networkHost(input.network);

  if (decision && host) {
    return { text: `${decision} network access`, target: host };
  }

  const path = text(input.file_path) ?? text(input.notebook_path);

  if (path) {
    const verb = FILE_VERBS[tool] ?? tool;

    return decision
      ? { text: `${decision} file ${verb.toLowerCase()}`, target: path }
      : { text: verb, target: fileName(path) };
  }

  const url = text(input.url);

  if (url) {
    if (!decision) return { text: "Fetch", target: url };

    // Leave credentials, query values and fragments out of the confirmation.
    const target = url
      .replace(/^(https?:\/\/)[^/?#]*@/i, "$1")
      .split(/[?#]/, 1)[0];

    return { text: `${decision} web request`, target };
  }

  const summary = text(input.description) ?? text(presentation?.description);

  if (summary) {
    if (!decision) return { text: summary };

    if (tool === "Codex file change") {
      return { text: `${decision} file changes`, target: summary };
    }

    return { text: `${decision} · ${summary}` };
  }

  return { text: decision ?? "Use", target: tool };
}

/** A permission request as the question it puts to the user: "Edit app.ts?" */
function permissionLine(request: Request) {
  const { text, target } = permissionAction(request);
  const line = target ? `${text} ${target}` : text;
  const [first] = line.split(/\r?\n/, 1);

  return first === line ? first.replace(/[.?]*$/, "?") : `${first}…?`;
}

/** The first question, and how many more follow. */
function questionLine(task: Task) {
  const [first, ...rest] = pendingQuestions(task);
  const question = text(first?.question) ?? "Answer the worker’s question";

  return rest.length ? `${question} +${rest.length} more` : question;
}

/**
 * What a task that needs attention waits on, for the line under its title:
 * the worker's question, a permission request asked as a question, or the
 * status that pauses it, such as a rate limit. Undefined for other tasks.
 */
export function attentionLine(task: Task) {
  const ask = openAsk(task);
  if (ask) return ask;

  const request = task.pending_input;
  if (request?.kind === "question") return questionLine(task);
  if (request) return permissionLine(request);

  const { kind, label } = rowStatus(task);

  return statusTone(kind) === "attention" ? label : undefined;
}
