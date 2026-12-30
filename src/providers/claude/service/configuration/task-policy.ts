import { access } from "node:fs/promises";

import { RunError } from "../../../../core/service/features/providers/run-error.ts";
import {
  approvalDecider,
  nativeInputPolicy,
  type ProviderTaskPolicy,
  type TaskPreparation,
} from "../../../../core/service/features/providers/task-policy.ts";
import {
  optionsForProvider,
  withProviderOptions,
} from "../../../../core/shared/providers/options.ts";
import { supportsClaudeEffort } from "../../shared/metadata.ts";
import {
  exceedsPermission,
  resolveClaudePermission,
  resolveClaudePolicy,
} from "../../shared/permissions.ts";
import { claudeSettingsSchema } from "../../shared/settings.ts";
import {
  claudeStartOptionsSchema,
  readClaudeTaskOptions,
} from "../../shared/task-options.ts";

/**
 * The Claude options a task stores, from the options it asks for under
 * `provider`. Only the user can raise its mode or parent approval beyond the
 * settings, or turn off a sandbox the settings turn on.
 */
export function claudeStartOptions(context: TaskPreparation, provider: string) {
  const { input, defaults, authority } = context;

  const { sandbox, ...requested } = claudeStartOptionsSchema.parse(
    optionsForProvider(input.provider_options, provider),
  );

  const claude = claudeSettingsSchema.parse(defaults.providers.claude);

  const resolved = resolveClaudePermission(
    requested,
    claude.permission_mode,
    input.worker_profile,
  );

  if (
    authority !== "user" &&
    exceedsPermission(resolved.mode, claude.permission_mode)
  ) {
    throw new Error(
      "Task permission mode exceeds the user-approved native mode",
    );
  }

  const approval_decider = approvalDecider(context, requested.approval_decider);

  if (authority !== "user" && sandbox === false && claude.sandbox) {
    throw new Error("Only the user can turn off the sandbox");
  }

  return withProviderOptions(input.provider_options, provider, {
    ...requested,
    approval_decider,
    permission_mode: resolved.mode,
    permission_source: resolved.source,
    claude_policy: resolveClaudePolicy(claude, sandbox),
  });
}

const modelSettings =
  "A task runs every turn with the model settings it started with.";

// Clearing would leave the task's stored conversation out of step.
const conversation = "Start a new task for a fresh conversation.";

// Each turn launches Claude Code anew, so session state ends with the turn.
const acrossTurns = "Each turn starts a new Claude Code process.";

const userSettings = "It changes Claude Code settings outside the task.";
const outsideWork = "It starts work outside the task and its budget.";
const account = "It changes your Claude account.";
const artifacts = "Tasks can't publish artifacts to claude.ai.";
const terminal = "It changes only the terminal's display.";

/**
 * Claude Code's own commands that tasks run. Its other commands are refused
 * until checked, since one may change settings outside the task or need the
 * terminal. Skills and plugin commands are the user's own and always run.
 */
const supportedCommands = new Set([
  "artifact-capabilities",
  "artifact-diagramming",
  "claude-api",
  "claude-approvals",
  "code-review",
  "compact",
  "context",
  "dataviz",
  "debug",
  "fewer-permission-prompts",
  "init",
  "insights",
  "list-agents",
  "recap",
  "run",
  "run-skill-generator",
  "security-review",
  "simplify",
  "skill-doctor",
  "team-onboarding",
  "usage",
  "verify",
]);

/** Why some of Claude Code's own commands are refused, where it helps. */
const refusalReasons = new Map([
  ["model", modelSettings],
  ["effort", modelSettings],
  ["fast", "Change the task's speed in the panel instead."],
  ["advisor", modelSettings],
  ["clear", conversation],
  ["rename", "Rename the task instead."],
  ["loop", acrossTurns],
  ["goal", acrossTurns],
  ["reload-plugins", acrossTurns],
  ["reload-skills", acrossTurns],
  ["config", userSettings],
  ["autocompact", userSettings],
  ["output-style", userSettings],
  ["import", userSettings],
  ["auto-mode-setup", userSettings],
  ["update-config", userSettings],
  ["mcp", userSettings],
  ["plugin-authoring", userSettings],
  ["doctor", userSettings],
  ["ultrareview", outsideWork],
  ["batch", outsideWork],
  ["eval-builder", outsideWork],
  ["schedule", outsideWork],
  ["extra-usage", account],
  ["usage-credits", account],
  ["design", artifacts],
  ["design-sync", artifacts],
  ["slides", artifacts],
  ["whiteboard", artifacts],
  ["color", terminal],
  ["focus", terminal],
]);

export const claudeTaskPolicy = {
  ...nativeInputPolicy,
  prepareStart(context) {
    const { input } = context;

    if (input.approval_mode !== undefined) {
      throw new Error(
        "Claude uses permission_mode and approval_decider; approval_mode is only supported by execution-approval providers",
      );
    }

    const unsupported =
      input.reasoning_effort && !supportsClaudeEffort(input.reasoning_effort);

    if (unsupported && context.explicitEffort) {
      throw new Error(
        "Claude reasoning must be low, medium, high, xhigh or max",
      );
    }

    return {
      provider_options: claudeStartOptions(context, "claude"),
      ...(unsupported && { reasoning_effort: undefined }),
    };
  },
  parentMayApprove: (task) =>
    readClaudeTaskOptions(task).approval_decider === "parent_agent",
  // Only a missing transcript starts a new session. Other errors may be
  // temporary, so the turn fails and keeps the session.
  async validateSession(task) {
    if (!task.session_state_ref) return;

    await access(task.session_state_ref).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") {
          throw new RunError("session_missing", error.message);
        }

        throw error;
      },
    );
  },
  commandRefusal: (name, builtin) =>
    refusalReasons.get(name) ??
    (builtin && !supportedCommands.has(name)
      ? "Tasks run only the Claude Code commands checked to work in them."
      : undefined),
} satisfies ProviderTaskPolicy;
