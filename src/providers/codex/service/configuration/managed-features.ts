import { z } from "zod";

import { policyFacts } from "../../../../core/shared/providers/policy.ts";
import type { ProviderPolicy } from "../../../../core/shared/providers/types.ts";
import type { integrationConfig } from "./integrations.ts";

type FeatureRequirements = Record<string, boolean> | null | undefined;

/** Features the worker's questions, approvals and tool calls depend on. */
const requiredFeatures = new Set([
  "code_mode_host",
  "tool_call_mcp_elicitation",
  "default_mode_request_user_input",
]);

/** Features a delegated task can't support. Codex decides every other feature. */
const disabledFeatures = new Set([
  // Codex can continue a goal by itself after the task's turn ends.
  "goals",
  // Memory work runs in the background and writes to the user's Codex home.
  "memories",
  // A worker can't act on suggestions to install apps.
  "tool_suggest",
  "browser_use",
  "browser_use_external",
  "browser_use_full_cdp_access",
  "in_app_browser",
  "computer_use",
]);

export function childPolicy(
  features: FeatureRequirements,
): ProviderPolicy["subagents"] {
  // A managed V2 requirement enables children even if the V1 flag is off.
  if (features?.multi_agent_v2) return "required";

  const enabled =
    features?.multi_agent ?? features?.collab ?? features?.multi_agent_v2;

  return enabled === false ? "disabled" : undefined;
}

export const featureEntry = z.object({ name: z.string(), stage: z.string() });

// Codex also applies these legacy names, so an override must set both.
const featureAliases: Record<string, string> = {
  connectors: "apps",
  collab: "multi_agent",
  memory_tool: "memories",
  codex_hooks: "hooks",
};

// These pinned CLI features configure native integration discovery, trust and approvals.
const integrationFeatures = new Set([
  "apps",
  "apps_early_resource_discovery",
  "auth_elicitation",
  "hooks",
  "plugins",
  "remote_plugin",
  "plugin_sharing",
  "recommended_plugins",
  "skill_mcp_dependency_install",
  "untrusted_as_tool_output",
  "multi_environment_mcp",
  "non_prefixed_mcp_tool_names",
]);

function isIntegration(name: string) {
  return integrationFeatures.has(name) || name.startsWith("mcp_");
}

/** Whether a task asks Codex for MXC because neither settings nor policy choose a sandbox. */
export function preferMxc(
  catalog: z.infer<typeof featureEntry>[],
  features: FeatureRequirements,
  config?: z.infer<typeof integrationConfig>,
) {
  return (
    process.platform === "win32" &&
    !!config &&
    !config.windows?.sandbox &&
    config.features?.prefer_mxc == null &&
    features?.prefer_mxc === undefined &&
    catalog.some(
      ({ name, stage }) => name === "prefer_mxc" && stage !== "removed",
    )
  );
}

/** The value a task needs for a feature, or undefined to leave it to Codex. */
function taskFlag(name: string, integrations: boolean, subagents: boolean) {
  if (requiredFeatures.has(name)) return true;
  if (disabledFeatures.has(name)) return false;
  if (!integrations && isIntegration(name)) return false;
  if (name === "multi_agent") return subagents;

  // V2 allows children even when agents are disabled.
  if (name === "multi_agent_v2" && !subagents) return false;

  return undefined;
}

/** Apply managed requirements to the task's flags, or fail when they conflict. */
function applyRequirements(
  flags: Record<string, boolean>,
  features: FeatureRequirements,
) {
  for (const [name, required] of Object.entries(features ?? {})) {
    const canonical = featureAliases[name] ?? name;

    if (canonical === "multi_agent" || canonical === "multi_agent_v2") {
      flags[canonical] = features?.[canonical] ?? required;
      continue;
    }

    if (!(canonical in flags)) continue;

    if (required && !flags[canonical]) {
      throw new Error(
        isIntegration(canonical)
          ? `Managed Codex feature ${name} requires Use integrations in Settings.`
          : `Managed Codex feature ${name} isn't supported in delegated tasks.`,
      );
    }

    flags[canonical] = required;
  }
}

/**
 * Feature overrides for a worker thread. Features left out follow the user's
 * Codex settings and managed policy.
 */
export function scopedFeatures(
  catalog: z.infer<typeof featureEntry>[],
  features: FeatureRequirements,
  integrations: boolean,
  subagents = false,
  config?: z.infer<typeof integrationConfig>,
) {
  const flags: Record<string, boolean> = {};

  for (const { name, stage } of catalog) {
    const flag = taskFlag(name, integrations, subagents);
    if (stage !== "removed" && flag !== undefined) flags[name] = flag;
  }

  applyRequirements(flags, features);

  if (preferMxc(catalog, features, config)) {
    flags.prefer_mxc = true;
  }

  if (!flags.code_mode_host) {
    throw new Error("The Codex worker requires the native code-mode host.");
  }

  // Without elicitation Codex sends MCP approvals as ordinary questions to the parent.
  if (integrations && !flags.tool_call_mcp_elicitation) {
    throw new Error(
      "Use integrations requires native one-time MCP confirmations (tool_call_mcp_elicitation).",
    );
  }

  for (const [alias, canonical] of Object.entries(featureAliases)) {
    if (canonical in flags) flags[alias] = flags[canonical] ?? false;
  }

  return flags;
}

export function featureNotes(
  features: FeatureRequirements,
  catalog?: z.infer<typeof featureEntry>[],
) {
  const entries = Object.entries(features ?? {});
  if (!entries.length) return [];

  const names = (enabled: boolean) =>
    entries
      .filter(([, required]) => required === enabled)
      .map(([name]) => name)
      .join(", ");

  const notes = policyFacts({
    "Required features": names(true),
    "Disabled features": names(false),
  });

  if (!catalog) {
    notes.push({
      label: "Worker availability",
      detail:
        "Subagent Platform couldn't check these managed features against the worker.",
    });

    return notes;
  }

  try {
    scopedFeatures(catalog, features, true);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    notes.push({ label: "Worker availability", detail: error.message });
  }

  return notes;
}
