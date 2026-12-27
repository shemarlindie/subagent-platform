import * as z from "zod";

import type { SettingRow } from "../../../core/shared/settings/document-contract.ts";
import {
  settingSwitch,
  settingText,
} from "../../../core/shared/settings/setting-text.ts";
import {
  claudeOverrideDefaults,
  claudePermissionModes,
  claudePermissionModeSchema,
  permissionLabel,
} from "./permissions.ts";

/** Claude's settings block, saved under `providers.claude`. */
export const claudeSettingsSchema = z
  .strictObject({
    permission_mode: claudePermissionModeSchema
      .meta({
        title: "Claude permission mode",
        description:
          'Tasks use this mode unless you choose another. Your other Claude Code settings still apply while "Use Claude Code settings" is on.',
      })
      .default("auto"),
    // Restriction titles drop "Claude": their settings section already names it.
    sandbox: settingSwitch(
      claudeOverrideDefaults.sandbox,
      "Bash sandbox",
      "Turn on Claude Code's Bash sandbox for delegated tasks. When off, your Claude Code sandbox settings apply.",
    ),
    subagents: settingSwitch(
      claudeOverrideDefaults.subagents,
      "Allow subagents",
      "Delegated sessions may start subagents with the Agent tool.",
    ),
    claude_code_settings: settingSwitch(
      claudeOverrideDefaults.claude_code_settings,
      "Use Claude Code settings",
      "Load user, project and local settings after you approve each checkout. Turning this off skips those settings, including your deny rules, hooks and sandbox settings.",
    ),
    user_mcp: settingSwitch(
      claudeOverrideDefaults.user_mcp,
      "Use MCP servers",
      "Allow external servers only with Claude Code settings and approval for this checkout. Otherwise only platform MCP tools are available.",
    ),
  })
  .prefault({});

const field = claudeSettingsSchema.unwrap().shape;

const row = (key: keyof typeof field) => ({
  path: `providers.claude.${key}`,
  ...settingText(field[key]),
});

/** Claude's rows in its Settings section: the permission mode, then session restrictions. */
export const claudeSettingRows: SettingRow[] = [
  {
    kind: "select",
    ...row("permission_mode"),
    options: claudePermissionModes.map((mode) => ({
      value: mode,
      label: permissionLabel(mode),
    })),
  },
  { kind: "switch", ...row("sandbox") },
  { kind: "switch", ...row("subagents") },
  { kind: "switch", ...row("claude_code_settings") },
  { kind: "switch", ...row("user_mcp") },
];
