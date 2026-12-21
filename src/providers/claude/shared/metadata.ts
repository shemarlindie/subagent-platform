import type { ProviderMetadata } from "../../../core/shared/providers/metadata.ts";
import { reasoningLevels } from "../../../core/shared/tasks/reasoning.ts";
import {
  claudePermissionModes,
  permissionLabel,
  permissionModeName,
} from "./permissions.ts";

export function claudeMetadataFor(platform?: string) {
  return {
    displayName: "Claude",
    searchKeywords: ["claude", "anthropic", "claude code"],
    cliName: "Claude Code",
    signInCommand: "claude auth login",
    defaultEffortLevels: reasoningLevels.filter(
      (level) => level !== "none" && level !== "minimal",
    ),
    costBudgetHelp:
      "Claude checks cost after a response. Usage may exceed the budget, and interrupted usage may be missing.",
    nativePermissions: {
      permissionOption: "permission_mode",
      readOnlyMode: "plan",
      permissionSetting: "providers.claude.permission_mode",
      approvalDeciderOption: "approval_decider",
      sandbox: {
        option: "sandbox",
        unavailable:
          platform === "win32"
            ? "Claude Code requires WSL2 for Bash sandboxing on Windows."
            : undefined,
        setting: "providers.claude.sandbox",
        help: "Runs this task's Bash commands in Claude Code's sandbox. Starts from your setting.",
      },
      formTitle: "Claude permission mode",
      formHelp:
        'Claude Code\'s permission mode. "Use extension setting" uses your saved default.',
      options: (["inherit", ...claudePermissionModes] as const).map(
        (value) => ({
          value,
          label: permissionLabel(value),
          shortLabel: permissionModeName(value),
        }),
      ),
      help: 'Claude Code\'s permission mode. "Use extension setting" uses your saved default.',
      approvalDecider: true,
      approvalDeciderHelp:
        "Who answers permission requests that Claude Code doesn't decide itself.",
    },
  } satisfies ProviderMetadata;
}

export const claudeMetadata = claudeMetadataFor();
