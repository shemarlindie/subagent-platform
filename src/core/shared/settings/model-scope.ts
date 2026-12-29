import {
  modelSearchKeywords,
  providerMetadata,
} from "../providers/metadata.ts";
import { taggedModel, type ModelCatalog } from "../providers/model-provider.ts";
import {
  aboveEffortCap,
  catalogEntry,
  defaultModelName,
  effortCapReason,
  inheritedModel,
  modelAllowed,
  modelName,
  modelReasoning,
  MODELS_LIMITED,
  withEffortCap,
} from "../providers/policy.ts";
import type { SandboxSetup } from "../providers/sandbox-setup-contract.ts";
import type { ModelChoice, ProviderPolicy } from "../providers/types.ts";
import { roles } from "../tasks/model.ts";
import { reasoningLevels } from "../tasks/reasoning.ts";
import { scalarText, titleCase } from "../text.ts";
import type { ModelScope, SettingOption } from "./document-contract.ts";
import {
  modelScopePath,
  resolveModelDefaults,
  resolveTaskTarget,
} from "./model-defaults.ts";
import { settingAt } from "./setting-path.ts";

type Catalog = ModelCatalog & { policy?: ProviderPolicy };

export interface ScopeInput {
  values: unknown;
  providers: string[];
  catalogs: Catalog[];
  modelProviders?: string[];
  /** Worker limits the settings dialog must retain while editing. */
  unavailableSwitches?: Record<string, string>;
  /** Worker problems to show on a setting, by path. */
  warnings?: Record<string, string>;
  /** Sandbox setup that fixes a setting's warning, by path. */
  sandboxSetups?: Record<string, SandboxSetup>;
}

const modelOption = (
  model: ModelChoice,
  value: string,
  provider: string,
  group?: string,
): SettingOption => ({
  value,
  label: model.displayName,
  description: model.description || undefined,
  ...(group ? { group } : {}),
  keywords: modelSearchKeywords(provider),
});

/** Keep the saved ID, label and reasoning on the same worker while its list refreshes. */
function scopeChoices(
  { values, catalogs, providers }: ScopeInput,
  scope: string,
) {
  const providerScope = providers.includes(scope);

  const {
    target: saved,
    displayOwner: owner,
    provider: taskProvider,
    id,
  } = resolveTaskTarget(values, { profile: scope }, catalogs, providers);

  const fallback = providerScope ? scope : taskProvider;
  const selected = providerScope ? scope : (owner ?? fallback);
  const catalog = catalogs.find((c) => c.provider === selected);
  const provider = catalog?.provider ?? fallback;
  const match = catalogEntry(catalog?.models ?? [], id);

  const choices = catalogs.flatMap(({ provider: worker, models = [] }) => {
    if (providerScope && worker !== provider) return [];

    const group = providerScope
      ? undefined
      : (providerMetadata(worker)?.displayName ?? titleCase(worker));

    return models.map((model) => {
      const value = providerScope
        ? model.value
        : taggedModel(worker, model.value);

      return modelOption(model, model === match ? saved : value, worker, group);
    });
  });

  if (
    choices.length &&
    saved &&
    !choices.some((option) => option.value === saved)
  ) {
    choices.push({ value: saved, label: id });
  }

  return {
    provider,
    providerScope,
    owner,
    id,
    choices,
    ...(catalog?.removed_models?.includes(id) && { hint: "No longer listed." }),
  };
}

/**
 * One model/effort scope: its choices, and the effort levels its effective
 * model supports (undefined when unknown).
 */
function modelScope(scope: string, input: ScopeInput) {
  const { values, catalogs } = input;
  const scopePath = modelScopePath(scope);
  const modelPath = `${scopePath}.model`;
  const effortPath = `${scopePath}.reasoning_effort`;
  const savedEffort = scalarText(settingAt(values, effortPath), "default");

  const { provider, providerScope, owner, id, choices, hint } = scopeChoices(
    input,
    scope,
  );

  // The model this scope's tasks run: its own, then the scopes it inherits.
  const chain = { provider, profile: providerScope ? undefined : scope };

  const catalog = catalogs.find((item) => item.provider === provider);

  const models = catalog?.models ?? [];
  const saved = resolveModelDefaults(values, chain, catalogs);

  const effectiveModel =
    inheritedModel(catalog?.policy, models, saved.model) ?? "default";

  const { levels, supported, inherit, cap } = modelReasoning(
    models,
    effectiveModel,
    catalog?.policy,
    providerMetadata(provider)?.defaultEffortLevels,
  );

  // Profile scopes inherit their provider setting. Provider scopes inherit the runtime.
  const parent = providerScope
    ? undefined
    : resolveModelDefaults(values, { provider }, catalogs);

  const allowed = inheritedModel(catalog?.policy, models, parent?.model);

  const inheritModel = allowed
    ? modelName(models, allowed)
    : defaultModelName(models);

  const inheritEffort = inherit(parent?.reasoning_effort);
  const inheritLabel = inheritModel ? `Inherit (${inheritModel})` : "Inherit";

  const label = titleCase(scope);

  const limited = catalogs.some(
    ({ provider, policy }) =>
      policy?.available_models && (!providerScope || provider === scope),
  );

  const excluded =
    (!owner || owner === provider) &&
    !modelAllowed(catalog?.policy, models, id);

  const row: ModelScope = {
    id: scope,
    label,
    model: {
      path: modelPath,
      label: `${label} model`,
      options: choices.length
        ? [{ value: "", label: inheritLabel }, ...choices]
        : undefined,
      ...(limited && { footer: MODELS_LIMITED }),
      hint,
      ...(excluded && {
        warning:
          "Managed policy doesn't allow this model. New tasks use the default.",
      }),
    },
    effort: {
      path: effortPath,
      label: `${label} reasoning`,
      ...effortScope(supported, providerScope, savedEffort, cap, inheritEffort),
    },
  };

  return { row, providerScope, provider, effectiveModel, levels };
}

/**
 * A scope's effort choices: a provider's offers the levels its model
 * supports, when known, and others offer all of them. Levels above the
 * policy cap are locked, and Inherit names the level it lands on.
 */
function effortScope(
  levels: readonly string[],
  providerScope: boolean,
  savedEffort: string,
  cap: string | undefined,
  inherited: string | undefined,
) {
  const choices = providerScope
    ? [
        ...new Set([
          ...levels,
          ...(savedEffort === "default" ? [] : [savedEffort]),
        ]),
      ]
    : [...reasoningLevels];

  const unsupported =
    savedEffort !== "default" && !levels.includes(savedEffort);

  return {
    options: withEffortCap(
      [
        {
          value: "default",
          label: inherited ? `Inherit (${titleCase(inherited)})` : "Inherit",
        },
        ...choices.map((level) => ({ value: level, label: level })),
      ],
      cap,
    ),
    // Claude Code lowers a saved effort above the cap. A start skips one the
    // model can't run, so only that warning applies.
    ...(!unsupported &&
      cap &&
      aboveEffortCap(savedEffort, cap) && {
        warning: !levels.includes(cap)
          ? effortCapReason(cap)
          : `Managed policy doesn't allow this level. New tasks use ${titleCase(cap)}.`,
      }),
    unsupported,
  };
}

/** Resolve each scope once for both the settings form and the writable schema. */
export function modelScopes(input: ScopeInput) {
  return [...(input.modelProviders ?? input.providers), ...roles].map((scope) =>
    modelScope(scope, input),
  );
}
