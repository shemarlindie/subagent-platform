import type { KeyboardEvent } from "react";

import {
  Icon,
  ICONS,
  type IconName,
} from "../../../src/panel/shared/components/icons/icons.tsx";
import {
  previewPlanUsageStates,
  type PreviewPlanUsageState,
} from "../scenarios/plan-usage.ts";
import { FixtureCheck } from "./fixture-check.tsx";
import {
  hasProjectEdits,
  normalizeCwd,
  summarize,
  type LogEntry,
  type Settings,
} from "./host-helpers.ts";
import { ManagedPolicyField } from "./managed-policy-field.tsx";

export type InspectorTab = "bridge-log" | "host-settings" | "icon-catalog";

const tabs: { id: InspectorTab; label: string }[] = [
  { id: "bridge-log", label: "Bridge log" },
  { id: "host-settings", label: "Host settings" },
  { id: "icon-catalog", label: "Icon catalog" },
];

const iconNames = Object.keys(ICONS) as IconName[];

type InspectorProps = {
  claude: boolean;
  task: string;
  session: number;
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  resetProjects: () => void;
  log: LogEntry[];
  clearLog: () => void;
  activeInspectorTab: InspectorTab;
  setActiveInspectorTab: (tab: InspectorTab) => void;
};

export function Inspector({
  claude,
  task,
  session,
  settings,
  update,
  resetProjects,
  log,
  clearLog,
  activeInspectorTab,
  setActiveInspectorTab,
}: InspectorProps) {
  const {
    launch,
    source,
    threadId,
    cwd,
    autoRegister,
    claudeUnavailable,
    claudeSignInEnding,
    signedOut,
    claudeSandboxUnavailable,
    codexSandboxMissing,
    managedPolicy,
    planUsage,
    styles,
  } = settings;

  const inspectorTabs = claude
    ? tabs.filter((tab) => tab.id !== "icon-catalog")
    : tabs;

  // Arrow keys move and activate tabs; Home and End select the endpoints.
  const handleInspectorTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;

    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    );

    const currentIndex = tabs.indexOf(event.target as HTMLButtonElement);
    if (currentIndex < 0) return;

    event.preventDefault();

    let nextIndex =
      (currentIndex + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) %
      tabs.length;
    if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = tabs.length - 1;

    const nextTab = inspectorTabs.at(nextIndex);

    if (!nextTab) return;

    setActiveInspectorTab(nextTab.id);
    tabs[nextIndex]?.focus();
  };

  // Clears the inspector and returns focus to the toggle that opened it.
  const closeInspector = () => {
    update({ showInspector: false });

    requestAnimationFrame(() =>
      document.getElementById("inspector-toggle")?.focus(),
    );
  };

  return (
    <aside
      id="inspector-pane"
      className="inspector"
      aria-label="Development inspector"
      hidden={!settings.showInspector}
    >
      <div className="inspector-header">
        <div
          className="inspector-tabs"
          role="tablist"
          aria-label="Inspector sections"
          onKeyDown={handleInspectorTabKeyDown}
        >
          {inspectorTabs.map(({ id, label }) => (
            <button
              key={id}
              id={`inspector-tab-${id}`}
              className="inspector-tab"
              type="button"
              role="tab"
              aria-selected={activeInspectorTab === id}
              aria-controls="inspector-panel"
              tabIndex={activeInspectorTab === id ? 0 : -1}
              onClick={() => setActiveInspectorTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          className="inspector-close"
          type="button"
          aria-label="Close inspector"
          title="Close inspector"
          onClick={closeInspector}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      <section
        id="inspector-panel"
        className="inspector-panel"
        role="tabpanel"
        aria-labelledby={`inspector-tab-${activeInspectorTab}`}
        tabIndex={0}
      >
        {settings.showInspector && activeInspectorTab === "bridge-log" && (
          <>
            <div className="inspector-section-header">
              <strong>Bridge log</strong>
              <button type="button" onClick={clearLog}>
                Clear
              </button>
            </div>
            <ol className="log-entries">
              {log.map((entry) => (
                <li key={entry.id}>
                  <details>
                    <summary>
                      <time>{entry.time}</time> <b>{entry.kind}</b>{" "}
                      {summarize(entry)}
                    </summary>
                    <pre>{JSON.stringify(entry.detail, null, 2)}</pre>
                  </details>
                </li>
              ))}
            </ol>
          </>
        )}
        {activeInspectorTab === "host-settings" && (
          <div className="host-settings">
            <label>
              Thread ID
              <input
                key={`thread-${session}-${threadId}`}
                defaultValue={threadId}
                disabled={launch === "global" || Boolean(task)}
                onBlur={(e) => update({ threadId: e.target.value.trim() })}
              />
            </label>
            {!claude && (
              <>
                <label>
                  Sandbox cwd
                  <input
                    key={`cwd-${session}-${cwd}`}
                    defaultValue={cwd}
                    disabled={launch === "global" || Boolean(task)}
                    placeholder="file:///path/to/repository"
                    onBlur={(e) =>
                      update({ cwd: normalizeCwd(e.target.value) })
                    }
                  />
                </label>
                <FixtureCheck
                  checked={autoRegister}
                  live={source === "live"}
                  liveTitle="The live service uses your own setting."
                  onChange={(checked) => update({ autoRegister: checked })}
                >
                  Automatically add chat projects
                </FixtureCheck>
              </>
            )}
            <FixtureCheck
              checked={claudeUnavailable}
              live={source === "live"}
              liveTitle="The live service checks your installed Claude Code."
              onChange={(checked) => update({ claudeUnavailable: checked })}
            >
              Claude Code unavailable
            </FixtureCheck>
            <FixtureCheck
              checked={claudeSignInEnding}
              live={source === "live"}
              liveTitle="The live service reports your own sign-in."
              onChange={(checked) => update({ claudeSignInEnding: checked })}
            >
              Claude sign-in ending
            </FixtureCheck>
            <FixtureCheck
              checked={signedOut}
              live={source === "live"}
              liveTitle="The live service checks your own sign-ins."
              onChange={(checked) => update({ signedOut: checked })}
            >
              Signed out
            </FixtureCheck>
            <FixtureCheck
              checked={claudeSandboxUnavailable}
              live={source === "live"}
              liveTitle="The live service checks your installed Claude Code."
              onChange={(checked) =>
                update({ claudeSandboxUnavailable: checked })
              }
            >
              Claude sandbox unavailable
            </FixtureCheck>
            <FixtureCheck
              checked={codexSandboxMissing}
              live={source === "live"}
              liveTitle="The live service checks your installed Codex."
              onChange={(checked) => update({ codexSandboxMissing: checked })}
            >
              Codex sandbox missing
            </FixtureCheck>
            <label
              title={
                source === "live"
                  ? "The live service reads your account's usage."
                  : undefined
              }
            >
              Plan usage
              <select
                value={planUsage}
                disabled={source === "live"}
                onChange={(e) =>
                  update({
                    planUsage: e.target.value as PreviewPlanUsageState,
                  })
                }
              >
                {Object.entries(previewPlanUsageStates).map(
                  ([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ),
                )}
              </select>
            </label>
            <ManagedPolicyField
              value={managedPolicy}
              disabled={source === "live"}
              onChange={(value) => update({ managedPolicy: value })}
            />
            <div className="added-projects">
              <span>Added projects (fixtures)</span>
              {settings.addedProjects.length ? (
                <ul>
                  {settings.addedProjects.map((repository) => (
                    <li key={repository}>{repository}</li>
                  ))}
                </ul>
              ) : (
                <small>None. Add project registers here until reset.</small>
              )}
              <button
                type="button"
                disabled={!hasProjectEdits(settings)}
                onClick={resetProjects}
              >
                Reset projects
              </button>
            </div>
            {!claude && (
              <label>
                Host style variable overrides (JSON)
                <textarea
                  rows={6}
                  value={styles}
                  placeholder='{"--color-background-primary": "#fff"}'
                  onChange={(e) => update({ styles: e.target.value })}
                />
                <small>
                  Leave blank to omit host style variables. Captured light and
                  dark maps are available as development references.
                </small>
              </label>
            )}
          </div>
        )}
        {activeInspectorTab === "icon-catalog" && (
          <>
            <div className="inspector-section-header">
              <strong>Panel icons</strong>
              <span>{iconNames.length}</span>
            </div>
            <ul className="icon-catalog" aria-label="Panel icon catalog">
              {iconNames.map((name) => (
                <li key={name} className="icon-catalog-item">
                  <Icon name={name} size={18} />
                  <code>{name}</code>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </aside>
  );
}
