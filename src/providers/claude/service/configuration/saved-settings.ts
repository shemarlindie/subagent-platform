import {
  resolveSettings,
  type Settings,
  type SettingSource,
} from "@anthropic-ai/claude-agent-sdk";

import { logError } from "../../../../core/service/platform/logging/logger.ts";

/** Global discovery reads only user settings. An approved project adds its own layers. */
export function settingSources(
  enabled: boolean,
  project?: string,
): SettingSource[] {
  if (!enabled) return [];

  return project ? ["user", "project", "local"] : ["user"];
}

/** Commands and turns run in the workspace with settings from the approved checkout. */
export function taskSettingsScope(
  cwd: string,
  repository: string,
  enabled: boolean,
) {
  return {
    cwd,
    settingSources: settingSources(enabled, repository),
    ...(enabled && repository !== cwd && { projectConfigRoot: repository }),
  };
}

/**
 * The user's own Claude Code settings for a folder, merged as a session there
 * would see them. Empty when tasks don't use those settings or the read fails.
 */
export async function savedSettings(
  useSettings: boolean,
  cwd: string,
  resolve = () =>
    resolveSettings({ cwd, settingSources: settingSources(useSettings, cwd) }),
): Promise<Settings> {
  if (!useSettings) return {};

  try {
    return (await resolve()).effective;
  } catch (error) {
    logError("provider.saved_settings_read_failed", error);

    return {};
  }
}
