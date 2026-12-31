import { providerMetadata } from "../../../core/shared/providers/metadata.ts";
import { blockedModel } from "../../../core/shared/providers/model-errors.ts";
import { splitModel } from "../../../core/shared/providers/model-provider.ts";
import {
  aboveEffortCap,
  defaultModelName,
  effortCapReason,
  inheritedModel,
  modelAllowed,
  modelReasoning,
} from "../../../core/shared/providers/policy.ts";
import { speedChoices } from "../../../core/shared/providers/speed.ts";
import type {
  ModelChoice,
  ProviderPolicy,
} from "../../../core/shared/providers/types.ts";
import { resolveModelDefaults } from "../../../core/shared/settings/model-defaults.ts";
import { settingAt } from "../../../core/shared/settings/setting-path.ts";
import type { SettingsValues } from "../../../core/shared/settings/settings-schema.ts";
import { speedPath } from "../../../core/shared/settings/speed-setting.ts";
import {
  MODEL_ID_TOO_LONG,
  modelIdFits,
} from "../../../core/shared/tasks/model.ts";
import type { Worker } from "../../app/state/types.ts";
import { taskWorker, type TaskWorker } from "./delegation.ts";

function catalogState(
  worker: Worker | undefined,
  id: string,
  model?: ModelChoice,
) {
  return {
    removed: worker?.removed_models?.includes(id),
    canValidate:
      !!model && !worker?.models_partial && !worker?.model_discovery_error,
  };
}

function savedModel(
  defaults: SettingsValues,
  workers: Worker[],
  worker: TaskWorker,
) {
  const { provider, info } = worker;
  const saved = resolveModelDefaults(defaults, worker, workers);
  const models = info?.models ?? [];

  return {
    provider,
    models,
    model: inheritedModel(info?.policy, models, saved.model),
    effort: saved.reasoning_effort,
  };
}

/** The model a blank field inherits and the options for the model that runs. */
export function modelDefaults(
  defaults: SettingsValues,
  workers: Worker[],
  worker: TaskWorker,
  selectedModel: string,
) {
  const { provider, profile, info: workerInfo } = worker;
  const saved = savedModel(defaults, workers, worker);
  const selected = selectedModel.trim();

  // Clearing a model can switch workers. Only the fallback label follows that worker.
  const fallback = selected
    ? taskWorker({ profile, model: "" }, defaults, workers)
    : worker;

  const inherited =
    fallback.provider === provider
      ? saved
      : savedModel(defaults, workers, fallback);

  const runs = splitModel(selected).model || saved.model || "default";

  const { metadata, supported, inherit, cap } = modelReasoning(
    saved.models,
    runs,
    workerInfo?.policy,
    providerMetadata(provider, workerInfo?.metadata)?.defaultEffortLevels,
  );

  const speeds = speedChoices(metadata?.speeds);
  const speedAt = (id: unknown) => speeds.find((speed) => speed.id === id);

  return {
    provider,
    inherited: {
      provider: inherited.provider,
      models: inherited.models,
      value: inherited.model ?? defaultModelName(inherited.models),
    },
    reasoning: inherit(saved.effort),
    workerInfo,
    ...catalogState(workerInfo, runs, metadata),
    metadata,
    supported,
    cap,
    speeds,
    speed:
      speedAt(settingAt(defaults, speedPath(provider))) ??
      speedAt(metadata?.resolvedSpeed) ??
      speeds[0],
  };
}

/**
 * Whether the selected model's reasoning support is unknown, as for a typed ID
 * the model list lacks. False when the list itself couldn't load.
 */
export const reasoningUnknown = ({
  workerInfo,
  metadata,
}: ReturnType<typeof modelDefaults>) =>
  !workerInfo?.model_discovery_error &&
  (!metadata ||
    (metadata.supportsEffort !== false &&
      metadata.supportedEffortLevels === undefined));

/** Why a reasoning choice can't be used, or true when it can. */
export function validateReasoning(
  value: string,
  { provider, metadata, supported, cap }: ReturnType<typeof modelDefaults>,
) {
  if (!value || value === "default") return true;
  if (cap && aboveEffortCap(value, cap)) return effortCapReason(cap);

  return (
    supported.includes(value) ||
    `Choose a reasoning option supported by ${provider}${metadata ? ` model ${metadata.value}` : ""}: ${supported.length ? supported.join(", ") : "use the worker's default"}.`
  );
}

/** Why a typed model can't be used, or true when it can. */
export function validateModel(
  value: string,
  models: ModelChoice[],
  policy?: ProviderPolicy,
) {
  if (!modelIdFits(value)) return MODEL_ID_TOO_LONG;

  return (
    modelAllowed(policy, models, splitModel(value.trim()).model) || blockedModel
  );
}
