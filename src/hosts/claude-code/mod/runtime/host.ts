import type { RenderSurface, StoreRead, StoreSetResult } from "claude-code";

import type { ScrollTarget } from "./local-state.ts";

export const PANE_TITLE = "Delegated Work";

export type HostStorage = {
  log: (text: string) => void;
  storedKeys: () => Promise<string[]>;
  load: (key: string) => Promise<unknown>;
  save: (key: string, value: unknown) => Promise<void>;
  forget: (key: string) => Promise<void>;
  readVersioned: (key: string) => Promise<StoreRead>;
  writeVersioned: (
    key: string,
    value: unknown,
    ifVersion: number,
  ) => Promise<StoreSetResult>;
};

/** What the mod needs from Claude Code, so only the entry names the engine. */
export type Host = HostStorage & {
  appendPrompt: (text: string) => Promise<void>;
  /** The current session, which `/clear` replaces. */
  sessionId: () => Promise<string>;
  surfaces: () => Promise<readonly RenderSurface[]>;
  redraw: () => void;
  notify: (text: string) => void;
  /** Sends a prompt to this session as the user's own message. */
  submit: (text: string) => Promise<void>;
  copy: (text: string, surface?: RenderSurface) => Promise<void>;
  /** Scrolls the pane to an edge, or the least that shows an element. */
  scroll: (to: ScrollTarget) => Promise<void>;
  /** Focuses an element by its key, while the pane has the keyboard. */
  focus: (key: string) => Promise<void>;
  /** Opens the sidebar by default and reports placement to the caller. */
  openPane: (options?: {
    focus?: boolean;
    expanded?: boolean;
  }) => Promise<string>;
  /** Writes a file under the plugin's data folder and returns its path. */
  writeDataFile: (name: string, text: string) => Promise<string>;
  /** Lists regular files in a folder under the plugin's data directory. */
  listDataFiles: (
    folder: string,
  ) => Promise<{ name: string; path: string; mtimeMs: number }[]>;
  removeFile: (path: string) => Promise<void>;
  /** Sends a service tool call through the plugin's MCP server. */
  callPanelTool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
};
