import type { ToolFailure } from "../../../shared/panel/tool-reply.ts";
import type { InputAuthority, Task } from "../../../shared/tasks/model.ts";
import { privateTaskFields } from "../../../shared/tasks/task-list.ts";
import type { Control } from "../../features/tasks/runtime/control.ts";
import type { HostAdapter } from "../host/host-adapter.ts";
import { taskPanelContext } from "../panel/panel-context.ts";
import { observeTool } from "./tool-logging.ts";
import { agentTools } from "./tools/agent-tools.ts";
import type { AnyTool, ToolContext, ToolRequest } from "./tools/definition.ts";
import { userTools } from "./tools/user-tools.ts";

/** The task tools for a host, including any tools it supplies. */
export function definitions(
  c: Control,
  owner: string,
  host: ToolContext["host"],
  authority: InputAuthority = "parent",
): Record<string, AnyTool> {
  const context = { c, owner, authority, host };
  const tools: Record<string, AnyTool> = agentTools(context);

  for (const [name, d] of Object.entries(userTools(context))) {
    tools[name] = { ...d, userOnly: true };
  }

  return tools;
}

/** Whether agents can use a tool. The panel can use them all. */
export const offeredToAgents = (d: AnyTool, additionalTools: boolean) =>
  !d.userOnly && (additionalTools || !d.additional);

/** A task tool's MCP registration, shared by the HTTP and stdio servers. */
export function toolRegistration(
  d: AnyTool,
  host: HostAdapter,
  additionalTools: boolean,
) {
  const panel = d.panel ? host.panel : undefined;

  return {
    title: d.title,
    description: d.description,
    inputSchema: d.schema,
    ...(d.outputSchema ? { outputSchema: d.outputSchema } : {}),
    annotations: {
      // Claude Code reads the title here, and Codex reads the one above.
      title: d.title,
      readOnlyHint: d.readOnly === true,
      destructiveHint: d.destructive === true,
      openWorldHint: d.openWorld === true,
    },
    _meta: {
      ui: {
        visibility: offeredToAgents(d, additionalTools)
          ? (["model", "app"] as const)
          : (["app"] as const),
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

/** Keep structured failure details in MCP metadata, separate from the displayed message. */
export function toolError(failure: string | ToolFailure) {
  const { error: text, ...meta } =
    typeof failure === "string" ? { error: failure } : failure;

  return {
    isError: true,
    ...(Object.keys(meta).length && { _meta: meta }),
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
    ...(d.panel && result && typeof result === "object" && "id" in result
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
  request: ToolRequest & { userRoute?: boolean } = {},
) {
  const tools = definitions(c, owner, host, authority);
  const d = Object.hasOwn(tools, name) ? tools[name] : undefined;

  return observeTool(
    d ? name : "unknown",
    async () => {
      if (request.userRoute && !d?.userOnly) {
        throw new Error("Unknown user tool");
      }

      if (d?.userOnly && authority !== "user") {
        throw new Error("User tools require a user interface");
      }

      if (!d) throw new Error("Unknown tool");

      return withoutPrivateTaskState(
        await d.run(d.schema.parse(args ?? {}), request),
      );
    },
    d?.readOnly === true,
    request.signal,
  );
}
