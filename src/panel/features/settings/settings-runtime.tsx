import { useEffect, useState } from "react";

import type { RuntimeChoice } from "../../../core/shared/about/types.ts";
import { useController } from "../../app/state/controller-context.tsx";
import { SelectField } from "../../shared/components/select/select-field.tsx";
import { errorMessage } from "../../shared/utils/error-message.ts";
import {
  RUNTIME_KEYWORDS,
  RUNTIME_TITLE,
  runtimeNote,
  runtimeOptions,
  WINDOWS,
} from "./runtime-choice.ts";
import { SettingsSearchHighlight } from "./search/settings-search-highlight.tsx";
import type { SettingsSearch } from "./search/settings-search.ts";
import type { SettingsSectionView } from "./settings-sections.tsx";
import type { SettingsDocument } from "./types.ts";

/**
 * Where the plugin runs, on a Windows PC. Its choice applies at once, apart
 * from Save. Only an embedded panel's host can change it.
 */
export function runtimeSections(
  search: SettingsSearch,
  settings: SettingsDocument | undefined,
  embedded: boolean,
): SettingsSectionView[] {
  if (!settings?.runtime || !embedded) return [];
  const found = search.matches(RUNTIME_KEYWORDS);

  return [
    {
      id: "runtime",
      title: RUNTIME_TITLE,
      hidden: !found,
      matches: found ? 1 : 0,
      score: 3,
      content: <SettingsRuntime active={settings.runtime.distro} />,
    },
  ];
}

function SettingsRuntime({ active }: { active: string | null }) {
  const controller = useController();
  const [choice, setChoice] = useState<RuntimeChoice>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    controller
      .tool<RuntimeChoice>("app_get_runtime_choice")
      .then(setChoice, (reason: unknown) => setError(errorMessage(reason)));
  }, [controller]);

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
    <div className="setting-row">
      <div className="setting-text">
        <label htmlFor="settings-runtime" className="setting-label">
          <SettingsSearchHighlight text="Runs in" />
        </label>
        <p id="settings-runtime-note" className="help">
          {runtimeNote(choice, active)}
        </p>
      </div>
      <div className="setting-control">
        <SelectField
          id="settings-runtime"
          label="Runs in"
          value={(choice ? choice.distro : active) ?? WINDOWS}
          options={runtimeOptions(choice, active)}
          loading={saving}
          loadingLabel="Checking…"
          disabled={!choice}
          describedBy="settings-runtime-note"
          onValueChange={choose}
        />
      </div>
      {error && (
        <p className="form-error setting-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
