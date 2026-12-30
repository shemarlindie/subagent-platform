import type { ProviderMetadata } from "../../../core/shared/providers/metadata.ts";
import { reasoningLevels } from "../../../core/shared/tasks/reasoning.ts";
import {
  claudePermissionModes,
  permissionLabel,
  permissionModeName,
} from "./permissions.ts";

export const supportsClaudeEffort = (level: string) =>
  level !== "none" && level !== "minimal";

export const claudeMetadata = {
  displayName: "Claude",
  searchKeywords: ["claude", "anthropic", "claude code"],
  cliName: "Claude Code",
  signInCommand: "claude auth login",
  defaultEffortLevels: reasoningLevels.filter(supportsClaudeEffort),
  costBudgetHelp:
    "Claude checks cost after a response. Usage may exceed the limit, and interrupted usage may be missing.",
  nativePermissions: {
    permissionOption: "permission_mode",
    readOnlyMode: "plan",
    permissionSetting: "providers.claude.permission_mode",
    approvalDeciderOption: "approval_decider",
    sandbox: {
      option: "sandbox",
      setting: "providers.claude.sandbox",
      help: "Runs this task's Bash commands in Claude Code's sandbox. Starts from your setting.",
    },
    options: (["inherit", ...claudePermissionModes] as const).map((value) => ({
      value,
      label: permissionLabel(value),
      shortLabel: permissionModeName(value),
    })),
    help: 'Claude Code\'s permission mode. "Use saved default" follows the worker profile and your settings.',
    approvalDecider: true,
    approvalDeciderHelp:
      "Who answers permission requests that Claude Code doesn't decide itself.",
  },
} satisfies ProviderMetadata;

/** For a worker where Claude Code reports it can't sandbox Bash. */
export const claudeMetadataWithoutSandbox = {
  ...claudeMetadata,
  nativePermissions: {
    ...claudeMetadata.nativePermissions,
    sandbox: {
      ...claudeMetadata.nativePermissions.sandbox,
      unavailable: "Claude Code can't sandbox Bash on this worker.",
    },
  },
} satisfies ProviderMetadata;

export const claudeCapabilities = {
  interrupt: true,
  session_continue: true,
  session_state_portable: false,
  interactive_input: true,
  worktree: true,
  cost_budget: true,
  token_budget: false,
  // Settings can turn subagents off per user.
  subagents: true,
  parallel_subagents: true,
  dynamic_subagents: false,
  slash_commands: true,
};
