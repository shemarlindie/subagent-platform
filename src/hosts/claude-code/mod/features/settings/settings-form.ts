import { ADDITIONAL_TOOLS } from "../../../../../panel/features/settings/agent-editable.ts";
import {
  editCount,
  editedSections,
  fieldName,
  rowFieldNames,
  sectionPaths,
  sectionsForm,
  validateAmount,
  validateModelId,
  validateText,
  type SettingSection,
  type Values,
} from "../../../../../panel/features/settings/settings-layout.ts";
import {
  saveSettings,
  type SavedSettings,
} from "../../../../../panel/features/settings/settings-submission.ts";
import type { Panel } from "../../runtime/panel.ts";
import { view } from "../../ui/view.ts";

/** The sections as they apply in Claude Code. */
function paneSections(sections: SettingSection[]) {
  return sections.map((section) => ({
    ...section,
    rows: section.rows.flatMap((row): SettingSection["rows"] => {
      if (row.kind === "models") return [row];
      // Automatic chat project registration is a Codex setting.
      if (row.path === "projects.auto_register_chat") return [];
      if (row.path !== ADDITIONAL_TOOLS) return [row];

      // Each chat loads its own tools, so the note on restarting changes.
      return [
        { ...row, help: row.help?.with(-1, " Changes apply to new chats.") },
      ];
    }),
  }));
}

/** The opening and last saved values, which edits count from. */
const SAVED = "page:saved";
/** Whether a save found errors, which then show beside their fields. */
const CHECKED = "page:checked";
export const DISCARDING = "page:discarding";
/** The open settings page. */
export const OPEN = "page:settings:open";

/** The open document, and its form as edited and as last saved. */
function formValues({
  controller,
  local,
}: Pick<Panel, "controller" | "local">) {
  const { dialog } = controller.getSnapshot();
  const settings = dialog?.kind === "settings" ? dialog.settings : undefined;
  if (!settings) return;
  const { sections, values } = settings;
  const initial = sectionsForm(sections, values);
  const form = { ...initial };
  const draft = controller.dialogs.draft("settings") ?? {};

  // A draft from an earlier opening may hold settings that are gone.
  for (const [name, value] of Object.entries(draft)) {
    if (name in initial && typeof value === "string") form[name] = value;
  }

  const saved = local.get<SavedSettings>(SAVED);
  const baseline = saved?.opened === values ? saved.values : initial;

  const total = sections.reduce(
    (sum, section) => sum + editCount(section, form, baseline),
    0,
  );

  return { settings, sections, initial, form, baseline, total };
}

/** Each editable field's own rule, also used when saving the whole form. */
function fieldChecks(sections: SettingSection[], form: Values) {
  const checks: Record<string, (value: string) => string | boolean> = {};

  for (const row of sections.flatMap((section) => section.rows)) {
    if (row.kind === "models") {
      for (const { model } of row.scopes) {
        if (!model.options) checks[fieldName(model.path)] = validateModelId;
      }

      continue;
    }

    const { name, enabledName } = rowFieldNames(row);

    if (row.kind === "text") {
      checks[name] = (value) => validateText(row, value);
    } else if (row.kind === "budget" && enabledName) {
      checks[name] = (value) =>
        validateAmount(row, value, form[enabledName] === "true");
    }
  }

  return (name: string, text = form[name] ?? "") => {
    const result = checks[name]?.(text);

    return typeof result === "string" ? result : undefined;
  };
}

/** The settings form: what it shows, and what saving and leaving do. */
export function settingsForm() {
  const panel = view();
  const { controller, local, host } = panel;
  const values = formValues(panel);

  // Leaving with unsaved edits asks first.
  controller.guardDismiss(() => {
    if (!formValues(panel)?.total) return true;
    local.set(DISCARDING, true);

    return false;
  });

  if (!values) return;
  const { settings, sections, initial, form, baseline } = values;

  const error = local.get(CHECKED, false)
    ? fieldChecks(sections, form)
    : () => undefined;

  const defaults = sectionsForm(sections, settings.defaults);

  const apply = (entries: Values) => {
    local.forget("page:model-menu:");
    controller.dialogs.saveDraft("settings", entries);
    host.redraw();
  };

  return {
    ...values,
    shown: paneSections(editedSections(settings, form, initial)),
    error,
    /** Keep typing local until a count, reset action, hint or error changes. */
    field: (name: string, limit?: number) => ({
      value: form[name] ?? "",
      onInput(text: string) {
        const value = text.slice(0, limit);
        controller.dialogs.saveField("settings", name, value);
        if (value !== text) host.redraw();
      },
      redrawOn(text: string) {
        if (text === baseline[name]) return "saved";
        if (text === defaults[name]) return "default";

        return error(name, text) ?? Boolean(text.trim());
      },
    }),
    set: (name: string, value: string) => apply({ [name]: value }),
    /** Applies several values at once, such as a section's defaults. */
    apply,
    /** Puts back the saved values of the given sections. */
    revert: (shown: SettingSection[]) =>
      apply(
        Object.fromEntries(
          shown
            .flatMap(sectionPaths)
            .map((path) => [fieldName(path), baseline[fieldName(path)] ?? ""]),
        ),
      ),
    /** How many of a section's settings have unsaved edits. */
    edits: (section: SettingSection) => editCount(section, form, baseline),
    /** Returns whether the save succeeded, or the page with the first error. */
    async save(): Promise<boolean | string> {
      // Typing can advance the draft without drawing a new Save button.
      const current = formValues(panel);

      if (current?.settings !== settings) {
        host.notify("Reopen Settings to save your changes.");

        return false;
      }

      const validate = fieldChecks(sections, current.form);

      const refused = sections.find((section) =>
        sectionPaths(section).some((path) => validate(fieldName(path))),
      );

      local.set(CHECKED, Boolean(refused));
      if (refused) return refused.group ?? refused.id;

      return saveSettings(
        controller,
        settings,
        current.form,
        current.baseline,
        (saved) => {
          local.hold(SAVED, saved);
          local.set(DISCARDING, false);
        },
      );
    },
  };
}

export type SettingsForm = NonNullable<ReturnType<typeof settingsForm>>;
