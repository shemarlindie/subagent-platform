import { randomBytes } from "node:crypto";

import {
  acceptedContent,
  createRequestStateCodec,
  inputRequired,
  McpServer,
  type CallToolResult,
  type InputRequiredResult,
  type ServerContext,
} from "@modelcontextprotocol/server";
import {
  declaresTasksExtension,
  InMemoryTaskStore,
  TasksExtension,
} from "@modelcontextprotocol/server/ext/tasks";
import {
  serveStdio,
  StdioServerTransport,
} from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

import type { WslPaths } from "../../../shared/filesystem/wsl-paths.ts";
import {
  toolFailure,
  toolReplyError,
  unwrapToolReply,
  type ToolReply,
} from "../../../shared/panel/tool-reply.ts";
import { MAX_UPDATE_WAIT_MS } from "../../../shared/tasks/conversation/drafts.ts";
import { savedAdditionalTools } from "../../features/settings/additional-tools.ts";
import { MAX_MESSAGE_WAIT_SECONDS } from "../../features/tasks/conversation/message-poll.ts";
import type { TaskChanges } from "../../features/tasks/conversation/task-wait.ts";
import { type Control } from "../../features/tasks/runtime/control.ts";
import {
  readHints,
  type HostAdapter,
  type HostHints,
} from "../host/host-adapter.ts";
import { serverInstructions } from "../host/instructions.ts";
import { withPanelHints } from "../panel/panel-context.ts";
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
  offeredToAgents,
  toolError,
  toolRegistration,
  toolStructuredContent,
} from "./tools.ts";
import type { AnyTool } from "./tools/definition.ts";

const confirmation = z.object({
  confirm: z.boolean().meta({ title: "Confirm this decision" }),
});

/** The service's reply when a decision is the user's. The user tool checks `answer`. */
const confirmationRequired = z.object({
  confirmation_required: z.object({
    message: z.string(),
    answer: z.record(z.string(), z.unknown()),
  }),
  next_step: z.string(),
});

type Decision = {
  tool: string;
  answer: Record<string, unknown>;
  next_step: string;
};

/** Seals the decision the user sees, so their answer can't approve another. */
const decisions = createRequestStateCodec<Decision>({ key: randomBytes(32) });

/**
 * Forwards a call. When the decision is the user's, it asks them in the host,
 * which repeats the call with what they said. The tool's `app_` version then
 * takes the confirmed answer.
 */
async function forwardDecision(
  forwardTool: ForwardTool,
  tool: string,
  args: Record<string, unknown>,
  mcpReq: ServerContext["mcpReq"],
): Promise<ToolReply | InputRequiredResult> {
  const asked = mcpReq.requestState<Decision>();

  if (asked) {
    mcpReq.signal.throwIfAborted();

    return acceptedContent(mcpReq.inputResponses, "decision", confirmation)
      ?.confirm
      ? forwardTool(asked.tool, asked.answer, mcpReq)
      : { error: "No confirmation received. " + asked.next_step };
  }

  const reply = await forwardTool(tool, args, mcpReq);

  const pending =
    "result" in reply
      ? confirmationRequired.safeParse(reply.result).data
      : undefined;

  if (!pending) return reply;
  const { message, answer } = pending.confirmation_required;

  return inputRequired({
    inputRequests: {
      decision: inputRequired.elicit({
        message,
        requestedSchema: confirmation,
      }),
    },
    requestState: await decisions.mint({
      tool: "app_" + tool,
      answer:
        "action" in answer ? { type: "project_review", ...answer } : answer,
      next_step: pending.next_step,
    }),
  });
}

function toolResult(d: AnyTool, reply: ToolReply): CallToolResult {
  if ("error" in reply) return toolError(reply);

  return {
    isError: false,
    content: [{ type: "text", text: JSON.stringify(reply) }],
    structuredContent: toolStructuredContent(d, reply.result),
  };
}

/**
 * Repeats the service's short waits until a task changes or none are running.
 * They share the first call's hints, since the chat can change during the
 * wait, as with `/clear`.
 */
async function waitUntilChanged(
  forwardTool: ForwardTool,
  args: Record<string, unknown>,
  hints: HostHints,
  signal: AbortSignal,
): Promise<ToolReply> {
  for (;;) {
    const reply = await forwardTool("wait_for_tasks", args, { hints, signal });
    if ("error" in reply) return reply;

    const { changed, running, marker } = reply.result as TaskChanges;
    if (changed.length || !running) return reply;
    args = { ...args, marker };
  }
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

  if (name === "wait_for_tasks") {
    return MAX_MESSAGE_WAIT_SECONDS * 1000 + 10000;
  }

  if (name === "app_wait_for_updates") {
    return Math.min(Number(args.wait_ms) || 0, MAX_UPDATE_WAIT_MS) + 10000;
  }

  return 30000;
}

/** Forwards a known tool with the hints its host provided, including user tools. */
export type ForwardTool = (
  tool: string,
  args: Record<string, unknown>,
  extra?: Partial<Pick<ServerContext["mcpReq"], "_meta" | "signal">> & {
    /** Replaces the hints read from `_meta`. */
    hints?: HostHints;
  },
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
export function runStdioProxy({
  host,
  name,
  extend,
  paths,
  connect = connectService,
}: StdioProxyOptions) {
  const service = serviceClient(connect);

  const owner = "local";

  // Definitions supply schemas only; the proxy forwards calls to the service.
  const tools = definitions({} as Control, owner, host);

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
      const hints = extra?.hints ?? hintsFor(extra?._meta);

      const response = await service.post(
        `${d.userOnly ? "user-tools" : "tools"}/${tool}`,
        args,
        {
          timeout: serviceTimeout(tool, args),
          headers: {
            ...(hints.directory && {
              "X-Host-Directory": encodeURIComponent(hints.directory),
            }),
            ...(hints.conversation && {
              "X-Host-Conversation": encodeURIComponent(hints.conversation),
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

  // The host chooses the protocol version with its first message.
  const createServer = async () => {
    const additionalTools = savedAdditionalTools(owner);
    const waits = new InMemoryTaskStore();
    const tasks = host.continuesFromTasks && new TasksExtension(waits);

    const server = new McpServer(
      {
        name,
        title: "Subagent Platform",
        version: packageVersion,
        icons: productGlyphIcons,
      },
      {
        instructions: serverInstructions(additionalTools),
        capabilities: host.capabilities,
        extensions: tasks ? [tasks] : [],
        requestState: decisions,
      },
    );

    const extended = new Set((await extend?.(server, forwardTool)) ?? []);

    for (const [tool, d] of Object.entries(tools)) {
      if (extended.has(tool)) continue;
      // Only an embedded panel needs the tools agents don't get.
      if (!host.panel && !offeredToAgents(d, additionalTools)) continue;

      server.registerTool(
        tool,
        toolRegistration(d, host, additionalTools),
        async (args, ctx: ServerContext) => {
          const { mcpReq } = ctx;

          if (
            tool === "wait_for_tasks" &&
            tasks &&
            declaresTasksExtension(ctx)
          ) {
            const task = await tasks.create(ctx, { ttlMs: null });
            const wait = waits.handle(task.taskId);

            const hints = hintsFor(mcpReq._meta);

            void waitUntilChanged(forwardTool, args, hints, wait.signal).then(
              (changes) => wait.complete(toolResult(d, changes)),
            );

            return task;
          }

          const reply = await forwardDecision(forwardTool, tool, args, mcpReq);

          return "resultType" in reply ? reply : toolResult(d, reply);
        },
      );
    }

    if (host.panel) {
      const panel = delegationPanel(
        host.panel,
        packagePath("dist/app.html"),
        undefined,
        async (args) =>
          unwrapToolReply(await forwardTool("app_get_panel_context", args)),
      );

      server.registerTool(
        panel.name,
        panel.tool,
        async (args, { mcpReq }): Promise<CallToolResult> => {
          try {
            return await panel.open(
              withPanelHints(args, hintsFor(mcpReq._meta)),
            );
          } catch (error) {
            return toolError(String(error));
          }
        },
      );

      server.registerResource(
        panel.title,
        panel.uri,
        panel.resource,
        panel.read,
      );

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

    return server;
  };

  // Match the service's 70 MiB upload routes. The SDK defaults to 10 MiB.
  const transport = new StdioServerTransport(process.stdin, process.stdout, {
    maxBufferSize: 70 * 1024 * 1024,
  });

  serveStdio(createServer, {
    transport,
    onerror: (error) =>
      console.error(`Proxy transport error: ${error.message}`),
  });

  // After an oversized frame or a failed write, the transport pauses stdin.
  // Waiting for EOF would leave the proxy and its presence stream alive.
  const close = transport.onclose;

  transport.onclose = () => {
    close?.();
    const stdinClosed = process.stdin.readableEnded || process.stdin.destroyed;

    console.error(
      `Proxy stopping: ${stdinClosed ? "stdin" : "transport"} closed`,
    );

    process.exit(stdinClosed ? 0 : 1);
  };

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      console.error(`Proxy stopping: ${signal}`);
      // The handler is gone now, so the signal ends the process as usual.
      process.kill(process.pid, signal);
    });
  }
}
