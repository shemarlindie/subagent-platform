import { providerMetadata } from "../../../core/shared/providers/metadata.ts";
import { blockedModel } from "../../../core/shared/providers/model-errors.ts";
import { splitModel } from "../../../core/shared/providers/model-provider.ts";
import {
  aboveEffortCap,
  catalogEntry,
  effortCapReason,
  modelAllowed,
  modelReasoning,
  runtimeDefault,
} from "../../../core/shared/providers/policy.ts";
import { speedChoices } from "../../../core/shared/providers/speed.ts";
import type {
  ModelChoice,
  ProviderPolicy,
} from "../../../core/shared/providers/types.ts";
import { resolveModelDefaults } from "../../../core/shared/settings/model-defaults.ts";
import { settingAt } from "../../../core/shared/settings/setting-path.ts";
import { speedPath } from "../../../core/shared/settings/speed-setting.ts";
import {
  MODEL_ID_TOO_LONG,
  modelIdFits,
} from "../../../core/shared/tasks/model.ts";
import { reasoningLevels } from "../../../core/shared/tasks/reasoning.ts";
import type { Defaults, Worker } from "../../app/state/types.ts";
import type { TaskWorker } from "./delegation.ts";

function canValidate(worker: Worker | undefined, model?: ModelChoice) {
  return !!model && !worker?.models_partial && !worker?.model_discovery_error;
}

function noLongerListed(worker: Worker | undefined, model: string) {
  return worker?.removed_models?.includes(model);
}

/**
 * Resolve the inherited model and the reasoning and speed options for the
 * selected model. Profile settings take precedence over provider defaults.
 */
export function modelDefaults(
  defaults: Defaults,
  workers: Worker[],
  { provider, profile, info: workerInfo }: TaskWorker,
  selectedModel: string,
) {
  const policy = workerInfo?.policy;
  const saved = resolveModelDefaults(defaults, { provider, profile }, workers);

  const models = workerInfo?.models ?? [];

  // Only inherited models can fall back when policy blocks them.
  const inherited =
    saved.model && modelAllowed(policy, models, saved.model)
      ? saved.model
      : undefined;

  const runs = splitModel(selectedModel.trim()).model || inherited || "default";

  const { metadata, levels, allows, preferred, cap } = modelReasoning(
    models,
    runs,
    policy,
  );

  const runtime = runtimeDefault(models);

  const supported =
    levels ??
    providerMetadata(provider, workerInfo?.metadata)?.defaultEffortLevels ??
    reasoningLevels;

  const inheritedLevel = allows(saved.reasoning_effort) ?? preferred;

  const reasoning =
    inheritedLevel && aboveEffortCap(inheritedLevel, cap)
      ? cap
      : inheritedLevel;

  const running = catalogEntry(models, runs);
  const speeds = speedChoices(running?.speeds);
  const speedAt = (id: unknown) => speeds.find((speed) => speed.id === id);

  return {
    provider,
    model: inherited ?? runtime.model,
    // Show Default if the model doesn't support the cap itself.
    reasoning: supported.find((level) => level === reasoning),
    workerInfo,
    removed: noLongerListed(workerInfo, runs),
    canValidate: canValidate(workerInfo, metadata),
    metadata,
    supported,
    cap,
    speeds,
    speed:
      speedAt(settingAt(defaults, speedPath(provider))) ??
      speedAt(running?.resolvedSpeed) ??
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
