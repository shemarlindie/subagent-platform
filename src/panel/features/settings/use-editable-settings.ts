import { useMemo, useState } from "react";
import { useWatch } from "react-hook-form";

import { providerDefinitions } from "../../../core/shared/providers/registry.ts";
import { settingsSections } from "../../../core/shared/settings/settings-document.ts";
import type { SettingsDocument } from "../../app/state/types.ts";
import { usePersistedDialogForm } from "../../shared/forms/use-persisted-dialog-form.ts";
import {
  editCount,
  editedSections,
  sectionsForm,
  type Values,
} from "./settings-layout.ts";

// While settings load, assume every provider with settings is enabled, so the
// menu and a linked provider section keep their place.
let placeholders: ReturnType<typeof settingsSections> | undefined;

const loadingSections = () =>
  (placeholders ??= settingsSections({
    values: {},
    providers: providerDefinitions()
      .filter(({ settings }) => settings)
      .map(({ id }) => id),
    catalogs: [],
  }));

/** Bind the editable section definitions and defaults to a stable form baseline. */
export function useEditableSettings(settings?: SettingsDocument) {
  const sections = useMemo(
    () => settings?.sections ?? [],
    [settings?.sections],
  );

  const initial = useMemo<Values>(
    () => sectionsForm(sections, settings?.values ?? {}),
    [sections, settings?.values],
  );

  const fields = usePersistedDialogForm<Values>("settings", initial, {
    ready: Boolean(settings),
  });

  // A reread for new warnings keeps the opening values, and so the last save.
  const [saved, setSaved] = useState<{
    opened: SettingsDocument["values"];
    values: Values;
  }>();

  const baseline =
    saved && saved.opened === settings?.values ? saved.values : initial;

  const watched = useWatch({ control: fields.control });

  const form = useMemo(
    () => ({ ...initial, ...watched }) as Values,
    [initial, watched],
  );

  const shownSections = useMemo(
    () =>
      settings ? editedSections(settings, form, initial) : loadingSections(),
    [settings, form, initial],
  );

  const edits = sections.map((section) => editCount(section, form, baseline));

  const total = edits.reduce((sum, count) => sum + count, 0);

  return {
    sections,
    fields,
    baseline,
    saved: (submitted: Values) =>
      settings && setSaved({ opened: settings.values, values: submitted }),
    form,
    shownSections,
    edits,
    total,
  };
}
