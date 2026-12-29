import { tmpdir } from "node:os";

import {
  query,
  resolveSettings,
  type Query,
  type SDKControlInitializeResponse,
  type Settings,
} from "@anthropic-ai/claude-agent-sdk";

import {
  CachedRead,
  type CheckOptions,
} from "../../../../core/service/features/providers/cached-read.ts";
import {
  logError,
  logEvent,
} from "../../../../core/service/platform/logging/logger.ts";
import { within } from "../../../../core/service/platform/timeout.ts";
import type {
  ModelChoice,
  ProviderPolicy,
} from "../../../../core/shared/providers/types.ts";
import {
  claudeOverrideDefaults,
  claudePermissionModes,
  MODE_DISABLED_BY_POLICY,
  type ClaudePolicy,
} from "../../shared/permissions.ts";
import {
  accountFastSpeed,
  creditsCoverFastMode,
  savesFastMode,
} from "../configuration/fast-mode.ts";
import { savedSettings } from "../configuration/saved-settings.ts";
import {
  policySettings,
  readSessionSettings,
  settingsBlockMode,
  type SessionSettings,
  type SettingsReader,
} from "../configuration/session-settings.ts";
import { isSignedOut } from "../configuration/sign-in.ts";
import { otherPolicyKeys, policyNotes } from "./policy-notes.ts";
import { withReadSession } from "./session-reads.ts";

type Discovered = {
  models: ModelChoice[];
  /** A failed read is distinct from a successful read without limits. */
  policy: ProviderPolicy | undefined | null;
  /** Set only when the catalog was read. */
  signedOut?: boolean;
};

const SETTINGS_REASON = "Not available with your Claude Code setup";

const runsAsRoot = () =>
  process.getuid?.() === 0 && process.env.IS_SANDBOX !== "1";

/**
 * Modes the session's settings turn off, which a task would lose too. Claude
 * Code doesn't report which modes it allows, and refuses Bypass as root.
 */
function blockedModes(settings: SessionSettings | undefined) {
  const policy = policySettings(settings);

  return claudePermissionModes.flatMap((value) =>
    settingsBlockMode(value, settings?.effective) ||
    (value === "bypassPermissions" && runsAsRoot())
      ? [
          {
            value,
            fallback: "default",
            reason: settingsBlockMode(value, policy)
              ? MODE_DISABLED_BY_POLICY
              : SETTINGS_REASON,
          },
        ]
      : [],
  );
}

/**
 * Where policy comes from. `resolveSettings` sees what's on this computer and
 * not the admin console's, so policy only the session sees is the console's.
 */
async function policySource(
  resolve: typeof resolveSettings,
): Promise<ProviderPolicy["source"]> {
  try {
    const managed = (await resolve()).sources.find(
      ({ source }) => source === "managed",
    );

    return !managed || managed.policyOrigin === "remote" ? "console" : "device";
  } catch (error) {
    logError("provider.policy_source_failed", error);

    return undefined;
  }
}

/** The model ID a catalog entry runs. */
const modelId = ({ value, resolvedModel }: ModelChoice) =>
  resolvedModel ?? value;

/** The catalog's entry for a model ID, other than Default. */
const catalogEntry = (models: ModelChoice[], model: string) =>
  models.find(
    ({ value, resolvedModel }) =>
      value !== "default" && resolvedModel === model,
  );

/** Each model's own reasoning default or cap, by model name, when policy sets any. */
function byModel(policy: Settings, setting: "effortLevel" | "maxEffortLevel") {
  const levels = Object.entries(policy.modelSettings ?? {}).flatMap(
    ([model, settings]) =>
      settings[setting] ? [[model, settings[setting]]] : [],
  );

  return levels.length ? Object.fromEntries(levels) : undefined;
}

/**
 * Each entry with the reasoning it runs by default, and the Default entry
 * named Default and described as the model it runs. Claude Code's own
 * description reflects a managed allowlist, and misses a model that settings
 * or policy set.
 */
function withResolvedDefaults(
  models: ModelChoice[],
  settings: SessionSettings | undefined,
  efforts: Map<string, string> = new Map(),
) {
  const applied = settings?.applied?.model;
  const managed = !!policySettings(settings)?.model;

  return models.map((choice) => {
    const effort =
      choice.value === "default"
        ? settings?.applied?.effort
        : efforts.get(modelId(choice));

    const withEffort = effort ? { ...choice, resolvedEffort: effort } : choice;

    if (choice.value !== "default") return withEffort;

    // Named Default, as other providers name theirs, without Claude Code's
    // "(recommended)".
    const named = { ...withEffort, displayName: "Default" };

    if (!applied || choice.resolvedModel === applied) return named;

    const match = catalogEntry(models, applied);

    return {
      ...named,
      resolvedModel: applied,
      description: `Use the default model (currently ${match?.displayName ?? applied})${managed ? " · Set by managed policy" : ""}`,
      speeds: match?.speeds,
      resolvedSpeed: match?.resolvedSpeed,
      ...(match
        ? {
            supportsEffort: match.supportsEffort,
            supportedEffortLevels: match.supportedEffortLevels,
          }
        : {}),
    };
  });
}

/** The catalog, with the speeds this account can run each model at. */
async function withSpeeds(
  session: Query,
  initialized: SDKControlInitializeResponse,
  saved: () => Promise<Settings>,
): Promise<ModelChoice[]> {
  const { models } = initialized;

  const fast =
    models.some((model) => model.supportsFastMode) &&
    accountFastSpeed(initialized);

  if (!fast || !(await creditsCoverFastMode(session))) return models;

  const resolvedSpeed = savesFastMode(await saved())
    ? { resolvedSpeed: fast.id }
    : {};

  return models.map((model) =>
    model.supportsFastMode
      ? { ...model, speeds: [fast], ...resolvedSpeed }
      : model,
  );
}

/** What applies to new tasks, given the session's settings. */
async function policyFrom(
  settings: SessionSettings | undefined,
  models: ModelChoice[],
  resolve: typeof resolveSettings,
): Promise<ProviderPolicy | undefined> {
  const policy = policySettings(settings);
  const applied = settings?.applied;
  const modes = blockedModes(settings);

  if (!policy) {
    return modes.length
      ? { managed: false, blocked: modes, notes: [] }
      : undefined;
  }

  const source = await policySource(resolve);

  return {
    managed: true,
    source,
    blocked: modes,
    available_models: policy.availableModels,
    available_models_match: policy.availableModels
      ? (policy.availableModelsMatch ?? "prefix")
      : undefined,
    default_model:
      policy.model && applied
        ? {
            id: applied.model,
            name:
              catalogEntry(models, applied.model)?.displayName ?? applied.model,
          }
        : undefined,
    default_effort: policy.effortLevel || undefined,
    model_default_effort: byModel(policy, "effortLevel"),
    max_effort: policy.maxEffortLevel || undefined,
    model_max_effort: byModel(policy, "maxEffortLevel"),
    prompts_denied: policy.permissions?.denyInsteadOfPrompting || undefined,
    notes: policyNotes(policy),
  };
}

/**
 * The reasoning a model runs by default, read with the session switched to it.
 * The `model` flag switches the session itself, even over a managed model, and
 * far faster than `setModel`.
 */
async function effortOn(session: Query & SettingsReader, choice: ModelChoice) {
  await session.applyFlagSettings({ model: choice.value });
  const applied = (await readSessionSettings(session))?.applied;

  return applied?.model === modelId(choice)
    ? (applied.effort ?? undefined)
    : undefined;
}

/**
 * The reasoning each model with effort support runs by default, by model ID.
 * Claude Code reports only the session model's, and each model has its own.
 */
async function modelEfforts(
  session: Query & SettingsReader,
  models: ModelChoice[],
) {
  const efforts = new Map<string, string>();

  // An alias and its full ID read once.
  const reasoning = new Map(
    models
      .filter(
        (choice) =>
          choice.value !== "default" &&
          choice.supportsEffort !== false &&
          !!choice.supportedEffortLevels?.length,
      )
      .map((choice) => [modelId(choice), choice]),
  );

  try {
    for (const [id, choice] of reasoning) {
      const effort = await effortOn(session, choice);
      if (effort) efforts.set(id, effort);
    }
  } catch (error) {
    // Models stay useful with the levels read so far.
    logError("provider.effort_read_failed", error);
  }

  return efforts;
}

/** Reads the session's settings and policy, and logs what was found. */
async function readPolicy(
  session: Query & SettingsReader,
  models: ModelChoice[],
  resolve: typeof resolveSettings,
  scoped: boolean,
  started: number,
) {
  const settings = await readSessionSettings(session);
  const efforts = settings ? await modelEfforts(session, models) : new Map();
  const found = await policyFrom(settings, models, resolve);

  logEvent("info", "provider.policy_read", {
    // Whether a project's own settings applied, without naming the project.
    scoped,
    duration_ms: Math.round(performance.now() - started),
    // Without the session's settings, whether policy applies is unknown.
    settings_read: !!settings,
    managed: settings ? (found?.managed ?? false) : undefined,
    source: found?.source,
    blocked: found?.blocked.map(({ value }) => value).join(","),
    available_models: found?.available_models?.join(","),
    notes: found?.notes.map(({ label }) => label).join(","),
    other_keys: otherPolicyKeys(policySettings(settings) ?? {}).join(","),
    applied_model: settings?.applied?.model,
    applied_effort: settings?.applied?.effort ?? undefined,
    model_efforts: efforts.size,
  });

  return { settings, efforts, policy: found };
}

/** Read models and policy in a turnless session with the task's settings and folder. */
export class ClaudeDiscovery {
  private account?: string;
  private catalog = new CachedRead<Discovered>({
    failureEvent: "provider.discovery_failed",
    // Signing in elsewhere shows soon, and a start or recheck reads it at once.
    ttl: ({ signedOut }) => (signedOut ? 30_000 : 5 * 60_000),
    retryable: ({ signedOut }) => !!signedOut,
  });

  private settingsPolicy = new CachedRead<Discovered>({
    failureEvent: "provider.policy_read_failed",
  });

  constructor(
    private launch: typeof query,
    private executable: string,
    private configuration: Pick<
      ClaudePolicy,
      "claude_code_settings"
    > = claudeOverrideDefaults,
    private resolve: typeof resolveSettings = resolveSettings,
    private cwd?: string,
    private workers = tmpdir(),
    private accountChanged?: () => void,
  ) {}

  async models(refresh = false) {
    return (await this.catalog.get(() => this.discover(true), { refresh }))
      .models;
  }

  /**
   * Whether Claude Code says this folder has no sign-in or key. False when it
   * can't answer in time. Shares the models' session.
   */
  async signedOut(options?: CheckOptions) {
    const read = this.catalog.get(() => this.discover(true), options);

    try {
      const message = "Claude Code didn't report its sign-in in time";

      return !!(await within(read, message)).signedOut;
    } catch {
      // The read logs its own failure.
      return false;
    }
  }

  async policy() {
    // A picker already reads policy alongside the models. A start only needs settings.
    const current = this.catalog.current();

    const readSettings = () =>
      this.settingsPolicy.get(() => this.discover(false));

    const { policy } = await (current?.catch(readSettings) ?? readSettings());

    if (policy === null) {
      throw new Error("Claude Code could not read policy settings.");
    }

    return policy;
  }

  private async discover(includeModels: boolean) {
    const started = performance.now();
    const { claude_code_settings } = this.configuration;

    // Outside any project unless one is given, as a folder's own settings
    // apply only to tasks there.
    const cwd = this.cwd ?? this.workers;
    const settingSources: ("user" | "project" | "local")[] = [];

    if (claude_code_settings) {
      settingSources.push("user");
      if (this.cwd) settingSources.push("project", "local");
    }

    // Keep the SDK's separate Fast mode and policy reads in the identical scope.
    const resolve = () => this.resolve({ cwd, settingSources });

    let models: ModelChoice[] | undefined;
    let signedOut: boolean | undefined;

    return withReadSession<Discovered>(
      this.launch,
      claude_code_settings,
      {
        pathToClaudeCodeExecutable: this.executable,
        cwd,
        settingSources,
        // Hooks stay off, as in other reads.
        settings: { disableAllHooks: true, fastMode: true },
        permissionMode: "default",
        canUseTool: async () => ({
          behavior: "deny",
          message: "Model discovery cannot execute tools",
        }),
      },
      async (session) => {
        if (includeModels) {
          const initialized = await session.initializationResult();
          signedOut = isSignedOut(initialized.account);
          const account = JSON.stringify(initialized.account);
          if (this.account && this.account !== account) this.accountChanged?.();
          this.account = account;

          models = await withSpeeds(session, initialized, () =>
            savedSettings(claude_code_settings, cwd, resolve),
          );
        } else {
          models = [];
        }

        const { settings, efforts, policy } = await readPolicy(
          session,
          models,
          resolve,
          !!this.cwd,
          started,
        );

        return {
          models: withResolvedDefaults(models, settings, efforts),
          policy: settings ? policy : null,
          signedOut,
        };
      },
      (error) => {
        // A policy timeout still leaves a usable catalog if the session listed its models.
        if (!models) throw error;
        logError("provider.policy_read_failed", error);

        return {
          models: withResolvedDefaults(models, undefined),
          policy: null,
          signedOut,
        };
      },
    );
  }
}
