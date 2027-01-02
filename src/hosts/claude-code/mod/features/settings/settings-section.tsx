import { projectSetting } from "../../../../../panel/features/projects/approval-settings.ts";
import { agentEditableRow } from "../../../../../panel/features/settings/agent-editable.ts";
import type { SettingsSearch } from "../../../../../panel/features/settings/search/settings-search.ts";
import {
  differs,
  helpText,
  sectionsForm,
  type SettingSection,
} from "../../../../../panel/features/settings/settings-layout.ts";
import { Action } from "../../ui/action.tsx";
import { Box, Text } from "../../ui/elements.ts";
import { Facts } from "../../ui/facts.tsx";
import { Help } from "../../ui/feedback.tsx";
import { NavRow } from "../../ui/nav-row.tsx";
import { openFolderList } from "../projects/folder-trust-page.tsx";
import { ModelScopes } from "./model-scopes.tsx";
import { openApprovals } from "./project-approvals.tsx";
import { SettingRowView } from "./setting-row.tsx";
import type { SettingsForm } from "./settings-form.ts";

type PolicyProps = {
  groups: SettingSection["policyGroups"];
  title: string;
};

/** Each provider's managed policy, which settings can't change. */
const Policy = ({ groups = [], title }: PolicyProps) => (
  <Box flexDirection="column" gap="lg">
    {groups.map(({ title: name, description, facts }) => (
      <Box flexDirection="column" gap="sm">
        <Box flexDirection="column">
          {name !== title && <Text weight="semibold">{name}</Text>}
          <Help>{description}</Help>
        </Box>
        <Facts
          facts={facts.map(({ label, detail }) => ({ label, value: detail }))}
        />
      </Box>
    ))}
  </Box>
);

type SettingsSectionProps = {
  section: SettingSection;
  form: SettingsForm;
  /** Explains the settings it found and opens the instructions it matched. */
  search: SettingsSearch;
};

/** A section's settings, its managed policy and how to reset them. */
export function SettingsSectionView({
  section,
  form,
  search,
}: SettingsSectionProps) {
  const resets = sectionsForm([section], form.settings.defaults);
  const project = projectSetting(section.id);

  return (
    <Box flexDirection="column" gap="md">
      {section.help?.length ? <Help>{helpText(section.help)}</Help> : null}
      {project && (
        <NavRow
          flush
          id={
            project.provider === "codex" ? "folder-trust" : "project-approvals"
          }
          label={project.label}
          subtitle={project.help}
          onPress={
            project.provider === "codex"
              ? openFolderList
              : () => openApprovals()
          }
        />
      )}
      {section.rows.map((row) =>
        row.kind === "models" ? (
          <ModelScopes
            scopes={row.scopes.map((scope) => ({
              scope,
              match: search.scopeMatch(section, scope),
            }))}
            form={form}
          />
        ) : (
          <SettingRowView
            row={row}
            form={form}
            agentEditable={agentEditableRow(section, row)}
            explanation={search.rowMatch(section, row)?.explanation}
          />
        ),
      )}
      {section.policyGroups?.length ? (
        <Policy groups={section.policyGroups} title={section.title} />
      ) : null}
      {differs(resets, form.form) && (
        <Box>
          <Action
            id={`reset-${section.id}`}
            label="Reset to defaults"
            onPress={() => form.apply(resets)}
          />
        </Box>
      )}
    </Box>
  );
}
