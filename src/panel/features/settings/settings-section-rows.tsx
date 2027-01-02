import { titleCase } from "../../../core/shared/text.ts";
import { agentEditableRow } from "./agent-editable.ts";
import { ProjectSettingRow } from "./project-setting-row.tsx";
import { SettingsSearchHighlight } from "./search/settings-search-highlight.tsx";
import type { SettingsSearch } from "./search/settings-search.ts";
import {
  Help,
  SettingRowView,
  type SettingsControls,
} from "./settings-fields.tsx";
import { fieldName, type SettingSection } from "./settings-layout.ts";
import { ModelTable } from "./settings-model-table.tsx";

interface SettingsSectionRowsProps extends SettingsControls {
  section: SettingSection;
  result: ReturnType<SettingsSearch["sectionResult"]>;
  loading: boolean;
}

/** Keep filtered fields mounted so their drafts and validation stay active. */
export function SettingsSectionRows({
  section,
  result: { rows, policy },
  loading,
  control,
  register,
}: SettingsSectionRowsProps) {
  // Claude Code shares these labels but shows all providers together.
  const prefix = section.title + " ";

  const label = (text: string) =>
    section.group === "Providers" && text.startsWith(prefix)
      ? titleCase(text.slice(prefix.length))
      : text;

  return (
    <>
      {section.help?.length ? (
        <div className="settings-section-intro">
          <Help id={`settings-${section.id}-help`} parts={section.help} />
        </div>
      ) : null}
      {rows.map((item) => {
        if ("project" in item) {
          return (
            !loading && (
              <ProjectSettingRow
                key="project"
                setting={item.project}
                label={label(item.project.label)}
              />
            )
          );
        }

        const { row, scopes, match } = item;

        if (row.kind === "models") {
          return (
            <ModelTable
              loading={loading}
              key={row.scopes.map((scope) => scope.id).join(":")}
              scopes={scopes}
              control={control}
              register={register}
            />
          );
        }

        const explanation = match?.explanation;

        const noteId = explanation
          ? `settings-match-${fieldName(row.path)}`
          : undefined;

        return (
          <div key={row.path} className="settings-search-row" hidden={!match}>
            <SettingRowView
              row={{ ...row, label: label(row.label) }}
              agentEditable={agentEditableRow(section, row)}
              loading={loading}
              control={control}
              register={register}
              searchNoteId={noteId}
            />
            {explanation && (
              <p id={noteId} className="settings-search-note">
                <SettingsSearchHighlight text={explanation} />
              </p>
            )}
          </div>
        );
      })}
      {section.policyGroups?.map(({ title, description, facts }) => (
        <section
          className="settings-policy-group"
          key={title}
          aria-label={title}
          hidden={!policy}
        >
          <h3>
            <SettingsSearchHighlight text={title} />
          </h3>
          <p className="help">
            <SettingsSearchHighlight text={description} />
          </p>
          {facts.length > 0 && (
            <dl className="settings-facts">
              {facts.map(({ label, detail }) => (
                <div key={`${label}${detail}`} className="setting-row">
                  <dt className="setting-label">
                    <SettingsSearchHighlight text={label} />
                  </dt>
                  <dd className="help">
                    <SettingsSearchHighlight text={detail} />
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      ))}
    </>
  );
}
