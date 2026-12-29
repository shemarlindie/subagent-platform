import { panelSettingsDefaults } from "../../../core/shared/settings/settings-schema.ts";
import { DEFAULT_PAGE } from "../navigation/pages.ts";
import { CONNECTION } from "./connection.ts";
import type { PersistedViewState, Snapshot } from "./types.ts";

/** Seed navigation before the first render. The first list validates the restored task. */
export function initialState(view: PersistedViewState = {}): Snapshot {
  const { search = "", browsing = false } = view;
  const selected = browsing ? undefined : view.selected;

  return {
    page: view.page ?? DEFAULT_PAGE,
    browsing,
    selected,
    loadingTaskHistory: selected,
    tasks: [],
    workers: [],
    projectWorkers: {},
    sandboxSetup: {},
    workersLoaded: false,
    projects: [],
    projectsLoaded: false,
    events: [],
    activityCursor: 0,
    taskListLoading: true,
    revision: "HEAD",
    filter: view.filter ?? null,
    search,
    readCompletedPages: { search },
    tab: view.tab ?? "chat",
    connected: false,
    scopeKnown: false,
    busy: false,
    connection: CONNECTION.connecting,
    updating: false,
    panelSettings: panelSettingsDefaults,
    error: "",
    loginRequired: false,
    formError: "",
    scopeVersion: 0,
    undoRevision: 0,
    host: {
      canSend: false,
      canShare: false,
      canExpand: false,
      canOpenFiles: false,
      displayMode: "inline",
    },
  };
}
