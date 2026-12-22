import { useEffect, useState } from "react";

import type { RuntimeChoice } from "../../../core/shared/about/types.ts";
import { useController } from "../../app/state/controller-context.tsx";
import { SelectField } from "../../shared/components/select/select-field.tsx";
import { errorMessage } from "../../shared/utils/error-message.ts";
import { runtimeNote, runtimeOptions, WINDOWS } from "./runtime-choice.ts";

type SettingsRuntimeProps = {
  /** Where the service runs now. */
  value: string;
  /** The distro the service runs in now. */
  distro?: string;
};

/** Where the plugin runs, with the choice for its next start where the host's proxy offers it. */
export function SettingsRuntime({ value, distro }: SettingsRuntimeProps) {
  const controller = useController();
  const { embedded } = controller.transport;
  const [choice, setChoice] = useState<RuntimeChoice>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!embedded) return;

    controller
      .tool<RuntimeChoice>("app_get_runtime_choice")
      .then(setChoice, (reason: unknown) => setError(errorMessage(reason)));
  }, [controller, embedded]);

  function choose(next: string) {
    setSaving(true);
    setError(undefined);

    controller
      .tool<RuntimeChoice>("app_set_runtime_choice", {
        distro: next === WINDOWS ? null : next,
      })
      .then(setChoice, (reason: unknown) => setError(errorMessage(reason)))
      .finally(() => setSaving(false));
  }

  return (
    <div className="settings-about-action-row">
      <dt id="settings-runtime-label">Runs in</dt>
      <dd className="settings-about-action-value">
        {embedded ? (
          <SelectField
            id="settings-runtime"
            label="Runs in"
            value={(choice ? choice.distro : distro) ?? WINDOWS}
            options={runtimeOptions(choice, distro)}
            loading={saving}
            loadingLabel="Checking…"
            disabled={!choice}
            describedBy="settings-runtime-note"
            onValueChange={choose}
          />
        ) : (
          <span>{value}</span>
        )}
      </dd>
      {embedded && (
        <dd id="settings-runtime-note" className="settings-runtime-note">
          {runtimeNote(choice, distro)}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </dd>
      )}
    </div>
  );
}
