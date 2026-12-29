import { providerDefinitions } from "./registry.ts";
import type { ModelChoice } from "./types.ts";

/** A provider's model list, as `list_workers` reports it. */
export type ModelCatalog = {
  provider: string;
  models?: ModelChoice[];
  models_partial?: boolean;
  removed_models?: string[];
};

/** A model saved with the provider that runs it, such as `codex:gpt-5.5`. */
export const taggedModel = (provider: string, model: string) =>
  `${provider}:${model}`;

/**
 * Splits a model into its provider tag and model ID. Only a registered
 * provider ID counts as a tag, since IDs such as Bedrock's `…-v1:0` contain
 * colons themselves.
 */
export function splitModel(value: string) {
  const separator = value.indexOf(":");
  const provider = value.slice(0, separator);

  return separator > 0 &&
    providerDefinitions().some(({ id }) => id === provider)
    ? { provider, model: value.slice(separator + 1) }
    : { model: value };
}

/** Only complete catalogs can assign a task to a worker. */
export function modelProvider(value: string, catalogs: ModelCatalog[]) {
  return displayModelProvider(
    value,
    catalogs.filter((c) => !c.models_partial),
  );
}

/** Match a saved ID for display, including the last worker that listed it. */
export function displayModelProvider(value: string, catalogs: ModelCatalog[]) {
  const { provider, model } = splitModel(value);
  if (provider || !model || model === "default") return provider;

  const owners = catalogs.filter(({ models }) =>
    models?.some(
      (choice) => choice.value === model || choice.resolvedModel === model,
    ),
  );

  if (owners.length) {
    return owners.length === 1 ? owners[0]?.provider : undefined;
  }

  const removed = catalogs.filter((c) => c.removed_models?.includes(model));

  return removed.length === 1 ? removed[0]?.provider : undefined;
}
