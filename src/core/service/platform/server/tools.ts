import { acceptsHostDirectory } from "../../../shared/panel/panel-contract.ts";
import type { ToolFailure } from "../../../shared/panel/tool-reply.ts";
import { ProjectReviewError } from "../../../shared/projects/project-review.ts";
import { SendRejectedError } from "../../../shared/tasks/conversation/send-errors.ts";
import type { InputAuthority, Task } from "../../../shared/tasks/model.ts";
import { privateTaskFields } from "../../../shared/tasks/task-list.ts";
import type { Control } from "../../features/tasks/runtime/control.ts";
import type { HostAdapter, HostHints } from "../host/host-adapter.ts";
import { taskPanelContext } from "../panel/panel-context.ts";
import { observeTool } from "./tool-logging.ts";
import { agentTools } from "./tools/agent-tools.ts";
import type {
  AnyTool,
  ConversationHints,
  ToolContext,
} from "./tools/definition.ts";
import { userTools } from "./tools/user-tools.ts";

/** Optional host conversation correlation is a UI scope, never an access grant. */
export function withConversation(
  hints: ConversationHints | undefined,
  args: Record<string, unknown>,
  host: HostHints = {},
) {
  const session = host.conversation;

  if (
    hints === "panel" &&
    host.directory !== undefined &&
    acceptsHostDirectory(args, session)
  ) {
    args = { ...args, host_directory: host.directory };
  }

  // A selected task supplies its own scope; ambient chat hints cannot constrain it.
  if (
    !hints ||
    args.conversation_id !== undefined ||
    (hints === "panel" && args.task_id !== undefined)
  ) {
    return args;
  }

  return session?.trim() && session.length <= 256
    ? { ...args, conversation_id: session }
    : args;
}

/** The task tools for a host, including any tools it supplies. */
export function definitions(
  c: Control,
  owner: string,
  host: ToolContext["host"],
  authority: InputAuthority = "parent",
): Record<string, AnyTool> {
  const context = { c, owner, authority, host };
  const agent = agentTools(context);

  const tools: Record<string, AnyTool> = { ...agent };

  for (const [name, d] of Object.entries(userTools(context, agent))) {
    tools[name] = { ...d, userOnly: true };
  }

  return tools;
}

/** A task tool's MCP registration, shared by the HTTP and stdio servers. */
export function toolRegistration(d: AnyTool, host: HostAdapter) {
  const panel = d.panel ? host.panel : undefined;

  return {
    description: d.description,
    inputSchema: d.schema,
    ...(d.outputSchema ? { outputSchema: d.outputSchema } : {}),
    annotations: {
      readOnlyHint: d.readOnly === true,
      destructiveHint: d.destructive === true,
      openWorldHint: d.openWorld === true,
    },
    _meta: {
      ui: {
        visibility: d.userOnly
          ? (["app"] as const)
          : (["model", "app"] as const),
        ...(panel ? { resourceUri: panel.uri } : {}),
      },
    },
  };
}

/** Omit withdrawn messages and private recovery state from tool results. */
export function withoutPrivateTaskState(result: unknown) {
  if (
    result &&
    typeof result === "object" &&
    Object.keys(privateTaskFields).some((key) => key in result)
  ) {
    return { ...result, ...privateTaskFields };
  }

  return result;
}

/** Keep programmatic recovery hints on both HTTP and MCP errors. */
export function toolFailure(error: unknown): ToolFailure {
  return {
    error: error instanceof Error ? error.message : String(error),
    ...(error instanceof SendRejectedError && { send_rejected: true }),
    ...(error instanceof ProjectReviewError && {
      review_project: error.repository,
    }),
  };
}

/** Report a tool failure to the host, including a proven rejection when a send can be retried. */
export function toolError(failure: ToolFailure | string) {
  const { error: text, ...meta } =
    typeof failure === "string" ? { error: failure } : failure;

  return {
    isError: true,
    ...(Object.keys(meta).length > 0 && { _meta: meta }),
    content: [{ type: "text" as const, text }],
  };
}

/**
 * A tool result's structured content. A declared output schema describes the
 * result itself; panel tools add the context that selects the new task.
 */
export function toolStructuredContent(d: AnyTool, result: unknown) {
  if (d.outputSchema) return result as Record<string, unknown>;

  return {
    result,
    ...(d.panel
      ? { ...taskPanelContext(result as Task), tasks: [result] }
      : {}),
  };
}

export async function callTool(
  c: Control,
  owner: string,
  name: string,
  args: unknown,
  host: ToolContext["host"],
  authority: InputAuthority = "parent",
  hostDirectory?: string,
  userRoute = false,
) {
  const tools = definitions(c, owner, host, authority);
  const d = Object.hasOwn(tools, name) ? tools[name] : undefined;

  return observeTool(
    d ? name : "unknown",
    async () => {
      if (userRoute && !d?.userOnly) throw new Error("Unknown user tool");

      if (d?.userOnly && authority !== "user") {
        throw new Error("User tools require a user interface");
      }

      if (!d) throw new Error("Unknown tool");

      return withoutPrivateTaskState(
        await d.run(d.schema.parse(args ?? {}), hostDirectory),
      );
    },
    d?.readOnly === true,
  );
}
