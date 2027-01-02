/** Which settings the panels say agents can change. */
import { userOnlySetting } from "../../../core/shared/settings/settings-schema.ts";
import {
  sectionPaths,
  type SettingRow,
  type SettingSection,
} from "./settings-layout.ts";

/** The setting that lets agents change other settings. */
export const ADDITIONAL_TOOLS = "chat.additional_tools";

/** Whether agents can change most of a section, so its title says so. */
export function agentEditableSection(section: SettingSection) {
  const paths = sectionPaths(section);
  const userOnly = paths.filter(userOnlySetting);

  return userOnly.length < paths.length / 2;
}

/** Whether a setting says so itself, since its section doesn't. */
export const agentEditableRow = (
  section: SettingSection,
  row: Exclude<SettingRow, { kind: "models" }>,
) => !userOnlySetting(row.path) && !agentEditableSection(section);

/** What to call a section's settings, or a single setting. */
export function agentEditableSubject(section?: SettingSection) {
  if (!section) return "this";

  return section.rows.every(({ kind }) => kind === "models")
    ? "these models"
    : "these";
}
