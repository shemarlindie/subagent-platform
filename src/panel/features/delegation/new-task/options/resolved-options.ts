import { taggedModel } from "../../../../../core/shared/providers/model-provider.ts";
import { MODELS_LIMITED } from "../../../../../core/shared/providers/policy.ts";
import type { SpeedChoice } from "../../../../../core/shared/providers/types.ts";
import type { NewTaskState, Worker } from "../../../../app/state/types.ts";
import type { TaskWorker } from "../../delegation.ts";
import { modelDefaults } from "../../model-defaults.ts";
import {
  compactPermissionLabel,
  permissionChipLabel,
} from "../../permission-label.ts";
import {
  compactReasoningLabel,
  reasoningChipLabel,
} from "../../setting-labels.ts";
import type { permissionField } from "../../task-permission.ts";
import { modelChipLabel } from "./model-options.ts";

type ResolvedOptions = ReturnType<typeof resolvedOptions>;

/** Explain missing models when discovery fails or policy limits the list. */
function modelsFooter(workers: Worker[]) {
  if (
    workers.some(
      (worker) => worker.model_discovery_error && !worker.models?.length,
    )
  ) {
    return "Couldn't load every model list. Use More options to enter a model ID.";
  }

  return workers.some((worker) => worker.policy?.available_models)
    ? MODELS_LIMITED
    : undefined;
}

/** What the selected worker resolves to, once settings have loaded. */
export function resolvedOptions(
  newTask: NewTaskState,
  workers: Worker[],
  worker: TaskWorker,
  model: string,
) {
  const resolved = newTask.defaults
    ? modelDefaults(newTask.defaults, workers, worker, model)
    : undefined;

  const models = worker.info?.models ?? [];
  const inherited = resolved?.model;

  return {
    models,
    model:
      inherited &&
      modelChipLabel(
        models,
        workers,
        worker.provider ? taggedModel(worker.provider, inherited) : inherited,
      ),
    reasoning: resolved?.reasoning,
    supported: resolved?.supported ?? [],
    cap: resolved?.cap,
    speeds: resolved?.speeds,
    canValidate: resolved?.canValidate,
    removed: resolved?.removed,
    speed: resolved?.speed,
    modelsFooter: modelsFooter(workers),
  };
}

/** Abbreviate task options on screen and spell them out in the accessible label. */
export function settingsSummary(
  resolved: ResolvedOptions,
  workers: Worker[],
  { options, inheritedMode }: ReturnType<typeof permissionField>,
  [model = "", reasoning = "default", permission = ""]: string[],
  faster: SpeedChoice | undefined,
) {
  const modelLabel = modelChipLabel(
    resolved.models,
    workers,
    model,
    resolved.model,
  );

  const supportsReasoning = resolved.supported.length > 0;
  const reasoningShort = compactReasoningLabel(reasoning, resolved.reasoning);
  const reasoningText = reasoningChipLabel(reasoning, resolved.reasoning);
  const permissionText = permissionChipLabel(options, permission);

  // The summary names the mode an inherited choice runs.
  const runs =
    permission === "inherit" && inheritedMode
      ? permissionChipLabel(options, inheritedMode)
      : permissionText;

  const line = (parts: (string | false | undefined)[]) =>
    parts.filter(Boolean).join(" · ");

  return {
    summary: line([
      modelLabel,
      supportsReasoning && reasoningShort,
      runs && compactPermissionLabel(runs),
    ]),
    description: line([
      modelLabel,
      supportsReasoning &&
        (reasoningShort ? `${reasoningText} reasoning` : reasoningText),
      permissionText,
      faster && `${faster.name} speed`,
    ]),
  };
}
