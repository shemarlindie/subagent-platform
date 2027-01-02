import {
  McpServer,
  type CallToolResult,
  type ServerContext,
} from "@modelcontextprotocol/server";

import { toolFailure } from "../../../shared/panel/tool-reply.ts";
import { type Control } from "../../features/tasks/runtime/control.ts";
import { readHints, type AppHostAdapter } from "../host/host-adapter.ts";
import { serverInstructions } from "../host/instructions.ts";
import { panelTaskList, resolvePanelContext } from "../panel/panel-context.ts";
import { delegationPanel } from "../panel/panel.ts";
import { packageVersion } from "../service/runtime.ts";
import { productGlyphIcons } from "./product-glyph.ts";
import { observeTool } from "./tool-logging.ts";
import {
  definitions,
  toolError,
  toolRegistration,
  toolStructuredContent,
  withConversation,
  withoutPrivateTaskState,
} from "./tools.ts";

/** MCP errors keep the service message and confirmed outcomes. */
async function toolResult(
  run: () => Promise<CallToolResult>,
): Promise<CallToolResult> {
  try {
    return await run();
  } catch (error) {
    return toolError(toolFailure(error));
  }
}

export function mcp(
  c: Control,
  owner: string,
  host: AppHostAdapter,
  htmlPath: string,
) {
  const server = new McpServer(
    {
      name: "subx",
      title: "Subagent Platform",
      version: packageVersion,
      icons: productGlyphIcons,
    },
    {
      capabilities: { ...host.capabilities, tools: {} },
      instructions: serverInstructions,
    },
  );

  host.register(server, c);
  // The host registers its own tools above, so these are the core tools only.
  const { id, defaultProvider } = host;
  const tools = definitions(c, owner, { id, defaultProvider });

  for (const [name, d] of Object.entries(tools)) {
    server.registerTool(
      name,
      toolRegistration(d, host),
      (args, ctx: ServerContext) =>
        toolResult(async () => {
          const hints = readHints(host, ctx.mcpReq._meta);

          const result = withoutPrivateTaskState(
            await observeTool(
              name,
              () =>
                d.run(withConversation(d.conversation, args, hints), {
                  directory: hints.directory,
                  signal: ctx.mcpReq.signal,
                }),
              d.readOnly === true,
              ctx.mcpReq.signal,
            ),
          );

          return {
            content: [{ type: "text", text: JSON.stringify(result) }],
            structuredContent: toolStructuredContent(d, result),
          };
        }),
    );
  }

  const panel = delegationPanel(
    host.panel,
    htmlPath,
    (scope) => panelTaskList(c, owner, scope, "none"),
    (args) => resolvePanelContext(c, owner, args),
  );

  server.registerTool(panel.name, panel.tool, (args, ctx) =>
    toolResult(() =>
      panel.open(
        withConversation("panel", args, readHints(host, ctx.mcpReq._meta)),
      ),
    ),
  );

  server.registerResource(panel.title, panel.uri, panel.resource, panel.read);

  server.registerTool(panel.global.name, panel.global.tool, () =>
    toolResult(() => panel.global.open()),
  );

  return server;
}
