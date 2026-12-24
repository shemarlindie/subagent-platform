import { resolveSettings, type Settings } from "@anthropic-ai/claude-agent-sdk";

import { logError } from "../../../../core/service/platform/logging/logger.ts";

/**
 * The user's own Claude Code settings for a folder, merged as a session there
 * would see them. Empty when tasks don't use those settings or the read fails.
 */
export async function savedSettings(
  useSettings: boolean,
  cwd: string,
  resolve = resolveSettings,
): Promise<Settings> {
  if (!useSettings) return {};

  try {
    const { effective } = await resolve({
      cwd,
      settingSources: ["user", "project", "local"],
    });

    return effective;
  } catch (error) {
    logError("provider.saved_settings_read_failed", error);

    return {};
  }
}
