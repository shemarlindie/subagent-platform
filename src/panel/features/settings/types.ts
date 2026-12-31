import type { ActiveRuntime } from "../../../core/shared/about/types.ts";
import type { ScopeInput } from "../../../core/shared/settings/model-scope.ts";
import type { SettingSection } from "../../../core/shared/settings/settings-document.ts";
import type { SettingsValues } from "../../../core/shared/settings/settings-schema.ts";

type ModelScopeValues = SettingsValues["models"]["providers"][string];

/**
 * Saved settings as the panel reads them. Reads leave out a disabled
 * provider's model defaults, so provider entries may be missing.
 */
export type Defaults = Omit<SettingsValues, "models"> & {
  models: Omit<SettingsValues["models"], "providers"> & {
    providers: Partial<Record<string, ModelScopeValues>>;
  };
};

/** The settings document, as the settings page reads it from `app_get_settings`. */
export type SettingsDocument = {
  values: Defaults;
  defaults: Defaults;
  sections: SettingSection[];
  /** Rebuilds the sections as the user edits. Without it, they show as saved. */
  section_input?: Omit<ScopeInput, "values">;
  /** Set when the service belongs to a Windows PC, where the user can move it. */
  runtime?: ActiveRuntime;
};
