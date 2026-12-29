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

function uniqueOwner(listed: ModelCatalog[], removed: ModelCatalog[]) {
  const matches = listed.length ? listed : removed;

  return matches.length === 1 ? matches[0]?.provider : undefined;
}

/** Only complete lists can assign a worker. Retained matches still identify labels and limits. */
export function modelMatch(value: string, catalogs: ModelCatalog[]) {
  const { provider, model } = splitModel(value);

  if (provider || !model || model === "default") {
    return {
      id: model,
      owner: provider,
      displayOwner: provider,
      partial: false,
    };
  }

  const listed = catalogs.filter(({ models }) =>
    models?.some(
      (choice) => choice.value === model || choice.resolvedModel === model,
    ),
  );

  const removed = catalogs.filter((c) => c.removed_models?.includes(model));
  const complete = (c: ModelCatalog) => !c.models_partial;
  const owner = uniqueOwner(listed.filter(complete), removed.filter(complete));

  return {
    id: model,
    owner,
    displayOwner: owner ?? uniqueOwner(listed, removed),
    partial:
      listed.some((c) => c.models_partial) ||
      removed.some((c) => c.models_partial),
  };
}
