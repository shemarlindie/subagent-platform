import { modelMatch, type ModelCatalog } from "../providers/model-provider.ts";
import { roles } from "../tasks/model.ts";
import { scalarText } from "../text.ts";
import { settingAt } from "./setting-path.ts";

/**
 * A model scope's settings path: a provider (`models.providers.<id>`)
 * or a worker profile (`models.profiles.<id>`).
 */
export function modelScopePath(scope: string) {
  return (roles as readonly string[]).includes(scope)
    ? `models.profiles.${scope}`
    : `models.providers.${scope}`;
}

type ModelDefaultsScope = { provider?: string; profile?: string };

type TaskTarget = {
  profile: string;
  model?: string;
};

/**
 * Use the task model’s provider. Without a model, try the profile’s provider
 * if enabled. Otherwise use the default provider.
 */
export function resolveTaskTarget(
  values: unknown,
  { profile, model = "" }: TaskTarget,
  catalogs: ModelCatalog[],
  enabled: readonly string[],
) {
  const target =
    model || scalarText(settingAt(values, `${modelScopePath(profile)}.model`));

  const match = modelMatch(target, catalogs);

  const provider =
    match.owner && (model || enabled.includes(match.owner))
      ? match.owner
      : scalarText(settingAt(values, "task.provider"));

  return {
    target,
    provider,
    unresolved: !!target && target !== "default" && !match.owner,
    ...match,
  };
}

/**
 * Saved model and effort resolve separately through profile and provider
 * defaults. A profile's model applies only to the provider it belongs to,
 * and models come back without their provider tag. `catalogs` identify a
 * bare model ID.
 */
export function resolveModelDefaults(
  values: unknown,
  { provider, profile }: ModelDefaultsScope,
  catalogs: ModelCatalog[],
) {
  function read(scope?: string) {
    const path = scope && modelScopePath(scope);
    const value = path && scalarText(settingAt(values, path + ".model"));

    const effort =
      path && scalarText(settingAt(values, path + ".reasoning_effort"));

    const { id, owner } = modelMatch(value ?? "", catalogs);

    return {
      model: value && (!owner || owner === provider) ? id : undefined,
      effort: effort && effort !== "default" ? effort : undefined,
    };
  }

  const defaults = read(provider);
  const override = read(profile);

  return {
    model: override.model ?? defaults.model,
    reasoning_effort: override.effort ?? defaults.effort,
  };
}
