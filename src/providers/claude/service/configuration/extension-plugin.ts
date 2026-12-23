import type { Settings } from "@anthropic-ai/claude-agent-sdk";

/** This extension's Claude Code plugin, as `enabledPlugins` keys name it. */
const extensionPlugin = "subagent-platform";

/**
 * Turns off this extension's Claude Code plugin in a worker, for each
 * marketplace the user's settings name it from. A worker would otherwise start
 * the plugin's server and get the parent's tools and skill.
 */
export const extensionPluginOff = ({ enabledPlugins = {} }: Settings) =>
  Object.fromEntries(
    Object.keys(enabledPlugins)
      .filter((key) => key.startsWith(`${extensionPlugin}@`))
      .map((key) => [key, false]),
  );
