import { PassThrough } from "node:stream";

import {
  query,
  type Options,
  type Query,
  type Settings,
} from "@anthropic-ai/claude-agent-sdk";

import { within } from "../../../../core/service/platform/timeout.ts";
import { claudeEnvironment } from "../configuration/execution-environment.ts";
import {
  READ_TIMEOUT_MS,
  type SettingsReader,
} from "../configuration/session-settings.ts";

/** Run a bounded control read without submitting a turn or loading tools, hooks or MCP servers. */
export async function withReadSession<T>(
  launch: typeof query,
  options: Omit<Options, "settings"> & { settings?: Settings },
  read: (session: Query & SettingsReader, endInput: () => void) => Promise<T>,
  partial?: (error: unknown) => T,
) {
  const abortController = new AbortController();
  const prompt = new PassThrough({ objectMode: true });

  const session = launch({
    prompt,
    options: {
      // Account checks have no approved checkout and must skip personal credential helpers.
      settingSources: [],
      ...options,
      env: claudeEnvironment(process.env),
      abortController,
      persistSession: false,
      // Reading must not run the user's own hooks on every refresh.
      settings: { ...options.settings, disableAllHooks: true },
      settingsDelivery: "initialize",
      strictMcpConfig: true,
      mcpServers: {},
      tools: [],
    },
  }) as Query & SettingsReader;

  try {
    const result = within(
      Promise.resolve().then(() => read(session, () => prompt.end())),
      "Claude Code didn't answer in time",
      READ_TIMEOUT_MS,
      () => abortController.abort(),
    );

    return await (partial ? result.catch(partial) : result);
  } finally {
    prompt.end();
    session.close();
  }
}
