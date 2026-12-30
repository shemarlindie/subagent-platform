import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

import type { WslPaths } from "../../../shared/filesystem/wsl-paths.ts";
import {
  toolFailure,
  toolReplyError,
  unwrapToolReply,
  type ToolReply,
} from "../../../shared/panel/tool-reply.ts";
import { groupAnswer } from "../../../shared/projects/project-review.ts";
import { MAX_UPDATE_WAIT_MS } from "../../../shared/tasks/conversation/drafts.ts";
import { MAX_MESSAGE_WAIT_SECONDS } from "../../features/tasks/conversation/message-poll.ts";
import { type Control } from "../../features/tasks/runtime/control.ts";
import { readHints, type HostAdapter } from "../host/host-adapter.ts";
import { delegationPanel } from "../panel/panel.ts";
import { connectService } from "../service/launcher.ts";
import { packagePath, packageVersion } from "../service/runtime.ts";
import {
  serviceClient,
  type ServiceConnection,
} from "../service/service-client.ts";
import { linuxArguments, linuxDirectoryHint } from "../wsl/incoming-paths.ts";
import { productGlyphIcons } from "./product-glyph.ts";
import {
  definitions,
  toolError,
  toolRegistration,
  toolStructuredContent,
  withConversation,
} from "./tools.ts";
import { accessAnswer } from "./tools/response.ts";

const confirmationRequired = z.object({
  confirmation_required: z.object({
    message: z.string(),
    answer: z.union([accessAnswer, groupAnswer]),
  }),
  next_step: z.string(),
});

/** A cancelled tool call must also dismiss its outstanding host confirmation. */
async function confirmProject(
  server: McpServer,
  message: string,
  signal: AbortSignal,
) {
  const result = await server.server
    .elicitInput(
      {
        message,
        requestedSchema: {
          type: "object",
          properties: {
            confirm: { type: "boolean", title: "Confirm this decision" },
          },
          required: ["confirm"],
        },
      },
      { signal, timeout: 150000 },
    )
    .catch(() => undefined);

  if (!result || signal.aborted) return undefined;

  return result.action === "accept" && result.content?.confirm === true;
}

/**
 * How long a proxied call may take: the folder picker waits for the user,
 * and message and update reads wait as long as they were asked to, plus a
 * margin.
 */
function serviceTimeout(name: string, args: Record<string, unknown>) {
  if (name === "app_browse_project") return 150000;

  if (name === "list_messages") {
    const seconds = Math.min(
      Number(args.wait_seconds) || 0,
      MAX_MESSAGE_WAIT_SECONDS,
    );

    return Math.ceil(seconds * 1000) + 10000;
  }

  if (name === "app_wait_for_updates") {
    return Math.min(Number(args.wait_ms) || 0, MAX_UPDATE_WAIT_MS) + 10000;
  }

  return 30000;
}

type ProxyRequest = { _meta?: Record<string, unknown>; signal: AbortSignal };

/** Forwards a known tool with the hints its host provided, including user tools. */
export type ForwardTool = (
  tool: string,
  args: Record<string, unknown>,
  extra?: ProxyRequest,
) => Promise<ToolReply>;

export interface StdioProxyOptions {
  host: HostAdapter;
  /** The MCP server name the host shows. */
  name: string;
  /**
   * Registers the host's own proxy tools and resources before the server
   * connects. Returns the names of the tool API tools it registered, which the
   * proxy leaves alone.
   */
  extend?: (
    server: McpServer,
    forwardTool: ForwardTool,
  ) => void | Promise<string[]>;
  /** Set in a WSL distro, where the host still sends Windows paths. */
  paths?: WslPaths;
  /** Finds or starts the service. The default is this machine's own. */
  connect?: () => Promise<ServiceConnection>;
}

/**
 * Runs the stdio MCP server a host starts from its plugin. It finds or
 * launches the shared service and forwards every tool call to its tool API,
 * with the hints the host attached.
 */
export async function runStdioProxy({
  host,
  name,
  extend,
  paths,
  connect = connectService,
}: StdioProxyOptions) {
  const service = serviceClient(connect);

  // Definitions supply schemas only; the proxy forwards calls to the service.
  const tools = definitions({} as Control, "local", host);

  const hintsFor = (meta?: Record<string, unknown>) => {
    const hints = readHints(host, meta);
    if (!paths || !hints.directory) return hints;

    return { ...hints, directory: linuxDirectoryHint(paths, hints.directory) };
  };

  const forwardTool: ForwardTool = async (tool, input, extra) => {
    const d = Object.hasOwn(tools, tool) ? tools[tool] : undefined;

    if (!d) {
      return { error: `Unknown tool: ${tool}` };
    }

    let args = input;

    try {
      if (paths) args = linuxArguments(paths, input);
    } catch (error) {
      return { error: (error as Error).message };
    }

    // Writes continue after cancellation, so their failures still need logging.
    const signal = d.readOnly ? extra?.signal : undefined;
    const started = Date.now();

    // Hosts record proxy stderr. Messages can hold user content, so log only the outcome.
    const fail = (outcome: string) =>
      console.error(
        `Proxy tool failed: ${tool} ${outcome} after ${Date.now() - started} ms`,
      );

    try {
      const hints = hintsFor(extra?._meta);

      const response = await service.post(
        `${d.userOnly ? "user-tools" : "tools"}/${tool}`,
        withConversation(d.conversation, args, hints),
        {
          timeout: serviceTimeout(tool, args),
          headers: {
            ...(hints.directory && {
              "X-Host-Directory": encodeURIComponent(hints.directory),
            }),
            "X-Host": host.id,
          },
          readOnly: d.readOnly,
          signal,
        },
      );

      const body = await response.json();
      if (response.ok) return { result: body.result };
      fail(`HTTP ${response.status}`);

      return toolFailure(
        toolReplyError(body.error ?? "Service request failed", body),
      );
    } catch (error) {
      if (!signal?.aborted) {
        fail(error instanceof Error ? error.name : "NonError");
      }

      return {
        error: `Subagent Platform service unavailable: ${String(error)}`,
      };
    }
  };

  // Start finding or launching the service now. Calls wait for it.
  service.connect().catch(() => {});

  const server = new McpServer(
    { name, version: packageVersion, icons: productGlyphIcons },
    { instructions: host.instructions, capabilities: host.capabilities },
  );

  const extended = new Set((await extend?.(server, forwardTool)) ?? []);

  for (const [tool, d] of Object.entries(tools)) {
    if (extended.has(tool)) continue;
    // Only an embedded panel needs the user's tools and its own context.
    if (!host.panel && (d.userOnly || d.conversation === "panel")) continue;

    server.registerTool(
      tool,
      toolRegistration(d, host),
      async (args, extra: ProxyRequest): Promise<CallToolResult> => {
        let reply = await forwardTool(tool, args, extra);

        const confirmation =
          tool === "respond" && "result" in reply
            ? confirmationRequired.safeParse(reply.result).data
            : undefined;

        if (confirmation) {
          const { message, answer } = confirmation.confirmation_required;

          const confirmed = await confirmProject(server, message, extra.signal);

          if (confirmed === false && "type" in answer) {
            await forwardTool(
              "app_respond",
              { ...answer, approved: false },
              extra,
            );

            return toolError("Project access declined. Do not retry.");
          }

          if (!confirmed) {
            return toolError(
              "type" in answer
                ? "No confirmation received. " + confirmation.next_step
                : "No confirmation received. Check the current review in Needs you.",
            );
          }

          reply = await forwardTool(
            "app_respond",
            "type" in answer ? answer : { type: "project_review", ...answer },
            extra,
          );
        }

        if ("error" in reply) {
          return toolError(reply);
        }

        return {
          isError: false,
          content: [{ type: "text", text: JSON.stringify(reply) }],
          structuredContent: toolStructuredContent(d, reply.result),
        };
      },
    );
  }

  if (host.panel) {
    const panel = delegationPanel(
      host.panel,
      packagePath("dist/app.html"),
      undefined,
      async (args) =>
        unwrapToolReply(await forwardTool("get_panel_context", args)),
    );

    server.registerTool(
      panel.name,
      panel.tool,
      async (args, extra): Promise<CallToolResult> => {
        try {
          return await panel.open(
            withConversation("panel", args, hintsFor(extra._meta)),
          );
        } catch (error) {
          return toolError(String(error));
        }
      },
    );

    server.registerResource(panel.title, panel.uri, panel.resource, panel.read);

    server.registerTool(
      panel.global.name,
      panel.global.tool,
      async (): Promise<CallToolResult> => {
        try {
          return await panel.global.open();
        } catch (error) {
          return toolError(String(error));
        }
      },
    );
  }

  server.server.onerror = (error) =>
    console.error(`Proxy transport error: ${error.message}`);

  // After an oversized frame or a failed write, the transport pauses stdin.
  // Waiting for EOF would leave the proxy and its presence stream alive.
  server.server.onclose = () => {
    const stdinClosed = process.stdin.readableEnded || process.stdin.destroyed;

    console.error(
      `Proxy stopping: ${stdinClosed ? "stdin" : "transport"} closed`,
    );

    process.exit(stdinClosed ? 0 : 1);
  };

  // Match the service's 70 MiB upload routes. The SDK defaults to 10 MiB.
  await server.connect(
    new StdioServerTransport(process.stdin, process.stdout, {
      maxBufferSize: 70 * 1024 * 1024,
    }),
  );

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      console.error(`Proxy stopping: ${signal}`);
      // The handler is gone now, so the signal ends the process as usual.
      process.kill(process.pid, signal);
    });
  }
}
