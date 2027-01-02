import type {
  McpServer,
  ServerCapabilities,
} from "@modelcontextprotocol/server";

import { maxPathLength } from "../../../shared/filesystem/path-limit.ts";
import type { Control } from "../../features/tasks/runtime/control.ts";
import type { AnyTool, ToolContext } from "../server/tools/definition.ts";

/**
 * Chat context a host attaches to an MCP call. Hints correlate and suggest.
 * Only a host's own session project grants access, from a task start.
 */
export interface HostHints {
  /**
   * The chat's working directory as a local `file:` URI. Within the path limit
   * once read through `boundedHints`.
   */
  directory?: string;
  /** The host's chat or session identifier. */
  conversation?: string;
}

/** The panel's entrypoints and the host metadata merged into each. */
export interface HostPanel {
  /** The tool that opens the panel beside a chat. */
  name: string;
  /** The app-only tool that opens the panel across all projects. */
  globalName: string;
  /** The panel resource. Changing it invalidates host caches. */
  uri: string;
  toolMeta: Record<string, unknown>;
  globalToolMeta: Record<string, unknown>;
  resourceMeta: Record<string, unknown>;
}

/** What a host supplies to the MCP servers that serve it. */
export interface HostAdapter {
  /** The host's ID, which its stdio proxy sends in `X-Host`. */
  id: string;
  /**
   * The provider new tasks from this host use until the user saves another
   * for it.
   */
  defaultProvider: string;
  /**
   * The only provider whose plan usage the panel shows, for a host that shows
   * the others itself.
   */
  planUsageProvider?: string;
  /**
   * The directory hint is the folder the session runs in, set by the host.
   * Local starts approve it. Starts elsewhere require an existing grant.
   */
  sessionProject?: true;
  /** Continues the chat when an MCP task finishes, so a long wait can be one. */
  continuesFromTasks?: true;
  /** MCP server capabilities beyond tools. */
  capabilities: Pick<ServerCapabilities, "experimental">;
  /** Reads the hints from a request's metadata. Callers use `readHints`. */
  hints(meta: Record<string, unknown> | undefined): HostHints;
  /** The panel as an MCP App. A host whose plugin draws its own has none. */
  panel?: HostPanel;
  /** App-only tools the host adds to the tool API. */
  tools?(context: ToolContext): Record<string, AnyTool>;
}

/** A host that embeds the panel as an MCP App. */
export interface AppHostAdapter extends HostAdapter {
  panel: HostPanel;
  /** Registers the host's own tools and resources on the service's MCP server. */
  register(server: McpServer, c: Control): void;
}

/** The first host serves `/mcp` and requests without a host header. */
export type HostAdapters = readonly [AppHostAdapter, ...HostAdapter[]];

export function requestHost(hosts: HostAdapters, id: unknown) {
  return hosts.find((host) => host.id === id) ?? hosts[0];
}

/** Drops blank or overlong values. Every entry point passes its hints through this. */
export function boundedHints({ directory, conversation }: HostHints) {
  return {
    ...(directory && directory.length <= maxPathLength && { directory }),
    ...(conversation?.trim() && conversation.length <= 256 && { conversation }),
  } satisfies HostHints;
}

/** Reads a request's hints from the host, dropping values out of bounds. */
export const readHints = (
  host: HostAdapter,
  meta: Record<string, unknown> | undefined,
): HostHints => boundedHints(host.hints(meta));
