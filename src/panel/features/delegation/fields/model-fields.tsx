import { memo, useState } from "react";
import { useWatch, type UseFormReturn } from "react-hook-form";

import { taggedModel } from "../../../../core/shared/providers/model-provider.ts";
import { withEffortCap } from "../../../../core/shared/providers/policy.ts";
import type { SettingsValues } from "../../../../core/shared/settings/settings-schema.ts";
import { reasoningLevels } from "../../../../core/shared/tasks/reasoning.ts";
import { useController } from "../../../app/state/controller-context.tsx";
import type { DialogReadStatus, Worker } from "../../../app/state/types.ts";
import { Button } from "../../../shared/components/button/button.tsx";
import { AsyncControl } from "../../../shared/forms/async-control.tsx";
import { Field } from "../../../shared/forms/fields.tsx";
import { FormSelect } from "../../../shared/forms/form-select.tsx";
import { providerName } from "../../providers/provider-name.ts";
import { SpeedSwitch } from "../../speed/speed-switch.tsx";
import { pendingPlaceholder, type DelegateValues } from "../delegate-values.ts";
import type { TaskWorker } from "../delegation.ts";
import {
  modelDefaults,
  reasoningUnknown,
  validateReasoning,
} from "../model-defaults.ts";
import { useFormSpeed } from "../use-form-speed.ts";
import { ModelAutocomplete } from "./model-autocomplete.tsx";

interface ModelFieldsProps {
  form: UseFormReturn<DelegateValues>;
  worker: TaskWorker;
  defaults: SettingsValues;
  workers: Worker[];
  catalog: string;
  settings: DialogReadStatus;
  disabled: boolean;
  workersLoading: boolean;
}

/**
 * Group tagged models by worker. Each worker’s Default is an explicit
 * choice. A blank field inherits the profile’s model.
 */
function modelGroups(workers: Worker[]) {
  return workers.flatMap(({ provider, models = [] }) => {
    const items = models.map((model) => ({
      ...model,
      value: taggedModel(provider, model.value),
    }));

    return items.length
      ? [{ value: providerName(provider, workers), items }]
      : [];
  });
}

export const ModelFields = memo(function ModelFields({
  form,
  worker,
  defaults,
  workers,
  catalog,
  settings,
  disabled,
  workersLoading,
}: ModelFieldsProps) {
  const { control } = form;
  const settingsLoading = settings === "loading";

  const [selectedModel, selectedEffort] = useWatch({
    control,
    name: ["model", "reasoning_effort"],
  });

  const resolved = modelDefaults(defaults, workers, worker, selectedModel);

  const { provider, reasoning, workerInfo, supported } = resolved;
  const speed = useFormSpeed(form, resolved, disabled);

  return (
    <div className="two task-model-fields">
      <div>
        <Field id="model" label="Model">
          <AsyncControl
            loading={workersLoading || (settingsLoading && !selectedModel)}
            label="Loading model defaults and available models"
          >
            <ModelAutocomplete
              control={control}
              groups={modelGroups(workers)}
              models={workerInfo?.models ?? []}
              policy={workerInfo?.policy}
              placeholder={
                settings === "ready"
                  ? resolved.inherited.value || "Worker default"
                  : pendingPlaceholder(settingsLoading)
              }
              disabled={disabled}
            />
          </AsyncControl>
        </Field>
      </div>
      <p id="model-help" className="help">
        {worker.modelIssue ?? (
          <ModelHelp
            key={catalog}
            resolved={resolved}
            workers={workers}
            catalog={catalog}
          />
        )}
      </p>
      <div>
        <Field id="reasoning-effort" label="Reasoning">
          <FormSelect
            control={control}
            stableWhileOpen
            name="reasoning_effort"
            id="reasoning-effort"
            label="Reasoning"
            disabled={disabled}
            loading={
              workersLoading ||
              (settingsLoading &&
                (!selectedEffort || selectedEffort === "default"))
            }
            loadingLabel="Loading reasoning options"
            placeholder={
              settings !== "ready" && !selectedEffort
                ? pendingPlaceholder(settingsLoading)
                : undefined
            }
            rules={{ validate: (value) => validateReasoning(value, resolved) }}
            options={withEffortCap(
              [
                {
                  value: "default",
                  label: reasoning ? `Default (${reasoning})` : "Default",
                },
                // Stable options preserve the draft when switching providers or correcting an effort.
                ...reasoningLevels.map((level) => ({
                  value: level,
                  label: supported.includes(level)
                    ? level
                    : `${level} (unsupported by ${provider})`,
                })),
              ],
              resolved.cap,
            )}
          />
        </Field>
      </div>
      {speed.current && (
        <div className="task-speed-field">
          <span className="label">Speed</span>
          <SpeedSwitch
            choices={speed.choices}
            value={speed.current.id}
            onValueChange={(next) =>
              form.setValue("speed", next, { shouldTouch: true })
            }
          />
        </div>
      )}
    </div>
  );
});

function ModelHelp({
  resolved,
  workers,
  catalog,
}: Pick<ModelFieldsProps, "workers" | "catalog"> & {
  resolved: ReturnType<typeof modelDefaults>;
}) {
  const controller = useController();
  const [retrying, setRetrying] = useState(false);
  const { provider, workerInfo, inherited, removed } = resolved;

  if (!provider) {
    return "The profile and model determine which worker runs the task.";
  }

  function retry() {
    setRetrying(true);

    void controller.projectWorkerReads
      .load(catalog, true)
      .finally(() => setRetrying(false));
  }

  return (
    <>
      {removed && "No longer listed for this project. "}
      Runs on {providerName(provider, workers)}. Leave blank to use{" "}
      {inherited.value || "the worker's default"}.{" "}
      {workerInfo?.model_discovery_error && !workerInfo.models?.length ? (
        <>
          The model list is unavailable. Enter a model ID or alias.{" "}
          <Button
            variant="text"
            underline
            disabled={retrying}
            focusableWhenDisabled
            onClick={retry}
          >
            {retrying ? "Retrying…" : "Retry model list"}
          </Button>
        </>
      ) : (
        "Choose a model from the list or enter a model ID or alias."
      )}
      {reasoningUnknown(resolved) &&
        " Reasoning support for this model is unknown."}
    </>
  );
}
