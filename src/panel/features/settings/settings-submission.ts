import type { SettingsDocument } from "../../../core/shared/settings/settings-document.ts";
import type { Controller } from "../../app/state/controller.ts";
import { changes, type Values } from "./settings-layout.ts";

/** Warning refreshes keep the opening values. An import starts a new baseline. */
export type SavedSettings = {
  opened: SettingsDocument["values"];
  values: Values;
};

/** Save only the submitted edits and keep the form open for later changes. */
export function saveSettings(
  controller: Controller,
  settings: SettingsDocument,
  submitted: Values,
  baseline: Values,
  saved: (result: SavedSettings) => void,
) {
  const set = changes(settings.sections, submitted, baseline);

  return controller.submit(
    async () => {
      if (Object.keys(set).length) {
        await controller.tool("update_settings", { set });
      }

      return false;
    },
    () => saved({ opened: settings.values, values: submitted }),
  );
}

/** A successful import closes the current form so Settings reloads from the service. */
export function importSettings(
  controller: Controller,
  document: string,
  imported: (message: string) => void,
) {
  let ignored: string[] = [];

  return controller.submit(
    async () => {
      ({ ignored } = await controller.tool<{ ignored: string[] }>(
        "app_import_settings",
        { document },
      ));
    },
    () =>
      imported(
        ignored.length
          ? `Imported. Skipped: ${ignored.join(", ")}`
          : "Imported",
      ),
  );
}
