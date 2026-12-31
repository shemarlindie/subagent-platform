import { useEffect, useState } from "react";

import type { RuntimeChoice } from "../../../core/shared/about/types.ts";
import type { SettingsDocument } from "../../../core/shared/settings/settings-document.ts";
import { useController } from "../../app/state/controller-context.tsx";
import { SelectField } from "../../shared/components/select/select-field.tsx";
import { errorMessage } from "../../shared/utils/error-message.ts";
import {
  RUNTIME_KEYWORDS,
  RUNTIME_TITLE,
  runtimeField,
  WINDOWS,
} from "./runtime-choice.ts";
import { SettingsSearchHighlight } from "./search/settings-search-highlight.tsx";
import type { SettingsSearch } from "./search/settings-search.ts";
import type { SettingsSectionView } from "./settings-sections.tsx";

/**
 * Where the plugin runs, on a Windows PC. Its choice applies at once, apart
 * from Save.
 */
export function runtimeSections(
  search: SettingsSearch,
  settings: SettingsDocument | undefined,
  selected: string | undefined,
): SettingsSectionView[] {
  if (!settings?.runtime) return [];
  const found = search.matches(RUNTIME_KEYWORDS);

  return [
    {
      id: "runtime",
      title: RUNTIME_TITLE,
      hidden: !found,
      matches: found ? 1 : 0,
      score: 3,
      content: (
        <SettingsRuntime
          active={settings.runtime.distro}
          shown={selected === "runtime" || (search.active && found)}
        />
      ),
    },
  ];
}

type SettingsRuntimeProps = {
  active: string | null;
  /** Listing the distros runs WSL, so it waits until the section shows. */
  shown: boolean;
};

function SettingsRuntime({ active, shown }: SettingsRuntimeProps) {
  const controller = useController();
  const [choice, setChoice] = useState<RuntimeChoice>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  // A later read could undo a choice that is still being saved.
  const unread = shown && !choice;

  useEffect(() => {
    if (!unread) return;

    let current = true;

    controller.tool<RuntimeChoice>("app_get_runtime_choice").then(
      (read) => {
        if (!current) return;
        setChoice(read);
        setError(undefined);
      },
      (reason: unknown) => {
        if (current) setError(errorMessage(reason));
      },
    );

    return () => {
      current = false;
    };
  }, [controller, unread]);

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

  const { help, ...field } = runtimeField(choice, active);

  return (
    <div className="setting-row">
      <div className="setting-text">
        <label htmlFor="settings-runtime" className="setting-label">
          <SettingsSearchHighlight text={field.label} />
        </label>
        <p id="settings-runtime-note" className="help">
          {help}
        </p>
      </div>
      <div className="setting-control">
        <SelectField
          {...field}
          id="settings-runtime"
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
