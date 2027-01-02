import "./host.css";

import type {
  AppBridge,
  McpUiHostCapabilities,
} from "@modelcontextprotocol/ext-apps/app-bridge";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { useEffect, useRef, useState, type CSSProperties } from "react";

import { acceptsHostDirectory } from "../../../src/core/shared/panel/panel-contract.ts";
import type { Task } from "../../../src/core/shared/tasks/model.ts";
import type { UiStatePersistence } from "../../../src/panel/app/state/types.ts";
import { browserUiState } from "../../../src/panel/app/view-state.ts";
import { CLAUDE_CODE, DEFAULT_THEME, DEFAULT_WIDTH } from "../presets.ts";
import { PREVIEW_THREAD, previewTasks } from "../scenarios/fixtures.ts";
import { newestFirst } from "../scenarios/task-list-tools.ts";
import { ClaudePreview } from "./claude-preview.tsx";
import {
  codexMeta,
  delayFixtureRead,
  FIXTURE_SERVICE_TOOLS,
  fixtureCall,
  fixtureLaunchArgs,
  fixtureOptions,
  fixtureProjectEdit,
  fixtureServiceCall,
  HOST_SETTINGS_KEY,
  hostContext,
  settingsFrom,
  threadsOf,
  urlSettings,
  type LogEntry,
  type ProjectEdits,
  type Settings,
  type Thread,
} from "./host-helpers.ts";
import { HostToolbar } from "./host-toolbar.tsx";
import { Inspector, type InspectorTab } from "./inspector.tsx";
import { connectPanel, inspectToolCall } from "./panel-bridge.ts";

type DevHostWindow = Window & {
  __SUBAGENT_PLATFORM_DEV_UI_STATE__?: UiStatePersistence;
  /** The Bridge log, newest first, for capture scripts to read. */
  __SUBAGENT_PLATFORM_DEV_BRIDGE_LOG__?: LogEntry[];
};

const parentApproval =
  new URLSearchParams(location.search).get("parent") === "1";

const defaults: Settings = {
  source: "fixtures",
  launch: "thread",
  theme: DEFAULT_THEME,
  displayMode: "inline",
  width: DEFAULT_WIDTH,
  canSend: true,
  canShare: true,
  canDownload: true,
  canOpenFiles: true,
  showInspector: false,
  // The fixtures give most of their tasks to this thread.
  threadId: PREVIEW_THREAD,
  cwd: __DEV_HOST_CWD__,
  autoRegister: true,
  claudeUnavailable: false,
  claudeSignInEnding: false,
  signedOut: false,
  claudeSandboxUnavailable: false,
  codexSandboxMissing: false,
  runsIn: undefined,
  managedPolicy: "",
  planUsage: "normal",
  successfulBudgetUpdates: false,
  slowAsyncReads: false,
  taskList: "standard",
  addedProjects: [],
  removedProjects: [],
  projectNames: {},
  styles: "",
};

function updateLink(changes: Record<string, string>, clearView = false) {
  const url = new URL(location.href);

  if (clearView) {
    for (const key of [...url.searchParams.keys()]) {
      if (key.startsWith("dw_")) url.searchParams.delete(key);
    }
  }

  for (const [name, value] of Object.entries(changes)) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }

  history.replaceState(history.state, "", url);
}

function loadSettings(): Settings {
  const linked = urlSettings(location.search);

  try {
    return {
      ...settingsFrom(defaults, localStorage.getItem(HOST_SETTINGS_KEY)),
      ...linked,
    };
  } catch {
    return { ...defaults, ...linked };
  }
}

const fixtureThreads = threadsOf(newestFirst(previewTasks));

// The only export, so Fast Refresh can swap it in place. main.tsx mounts it.
export function Host() {
  const [claude, setClaude] = useState(
    () => new URLSearchParams(location.search).get("surface") === CLAUDE_CODE,
  );

  const [settings, setSettings] = useState(loadSettings);

  const [task, setTask] = useState(() => {
    const params = new URLSearchParams(location.search);

    return claude ||
      (settings.source === "fixtures" && params.get("launch") === "task")
      ? (params.get("dw_task") ?? "")
      : "";
  });

  const [viewState] = useState(() => browserUiState());

  const [activeInspectorTab, setActiveInspectorTab] =
    useState<InspectorTab>("bridge-log");

  const [session, setSession] = useState(0);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [height, setHeight] = useState(240);
  const bridge = useRef<AppBridge | undefined>(undefined);
  const [liveThreads, setLiveThreads] = useState<Thread[]>([]);

  // Read by the running session's tool calls, which a registration must not relaunch.
  const projectEdits = useRef<ProjectEdits>({
    addedProjects: settings.addedProjects,
    removedProjects: settings.removedProjects,
    projectNames: settings.projectNames,
  });

  const frame = useRef<HTMLIFrameElement>(null);

  const update = (patch: Partial<Settings>) =>
    setSettings((current) => ({ ...current, ...patch }));

  const applyEdits = (edits: ProjectEdits) => {
    projectEdits.current = edits;
    update(edits);
  };

  // Clearing projects changes what the panel was launched with, so relaunch.
  const resetProjects = () => {
    applyEdits({
      addedProjects: [],
      removedProjects: [],
      projectNames: {},
    });

    setSession((n) => n + 1);
  };

  // Keep recording while closed so Bridge log can show the session history later.
  const record = (kind: string, detail?: unknown) =>
    setLog((entries) =>
      [
        {
          id: (entries[0]?.id ?? 0) + 1,
          time: new Date().toLocaleTimeString(),
          kind,
          detail,
        },
        ...entries,
      ].slice(0, 200),
    );

  useEffect(() => {
    try {
      localStorage.setItem(HOST_SETTINGS_KEY, JSON.stringify(settings));
    } catch {}

    document.documentElement.dataset.theme = settings.theme;
  }, [settings]);

  useEffect(() => {
    const hostWindow = window as DevHostWindow;
    hostWindow.__SUBAGENT_PLATFORM_DEV_UI_STATE__ = viewState;

    return () => {
      if (hostWindow.__SUBAGENT_PLATFORM_DEV_UI_STATE__ === viewState) {
        delete hostWindow.__SUBAGENT_PLATFORM_DEV_UI_STATE__;
      }
    };
  }, [viewState]);

  useEffect(() => {
    (window as DevHostWindow).__SUBAGENT_PLATFORM_DEV_BRIDGE_LOG__ = log;
  }, [log]);

  const currentSettings: Settings = claude
    ? { ...settings, source: "fixtures" }
    : settings;

  // The frame receives appearance updates in place. Project changes apply to later reads.
  const {
    theme,
    displayMode,
    styles,
    width: _width,
    showInspector: _showInspector,
    addedProjects: _added,
    removedProjects: _removed,
    projectNames: _names,
    ...launchSettings
  } = currentSettings;

  const { source, launch } = launchSettings;
  const sessionKey = JSON.stringify([session, claude, task, launchSettings]);

  useEffect(() => {
    const iframe = frame.current;
    if (!iframe) return;

    const { canSend, canShare, canDownload, canOpenFiles } = settings;

    const capabilities: McpUiHostCapabilities = {
      serverTools: {},
      openLinks: {},
      logging: {},
      ...(canSend ? { message: { text: {} } } : {}),
      ...(canShare ? { updateModelContext: { structuredContent: {} } } : {}),
      ...(canDownload ? { downloadFile: {} } : {}),
      ...(canOpenFiles ? { experimental: { "openai/files": {} } } : {}),
    };

    const client =
      source === "live"
        ? new Client({ name: "panel-dev-host", version: "0.0.0" })
        : undefined;

    const connected = client?.connect(
      new StreamableHTTPClientTransport(
        new URL("/service/mcp", location.origin),
      ),
    );

    // The Thread picker reads outside the panel. Ignore a closed session's response.
    if (client && connected) {
      void connected
        .then(() =>
          client.callTool({
            name: "app_list_tasks",
            arguments: {
              conversation_id: null,
              archived: "include",
              read_completed: "all",
            },
          }),
        )
        .then(({ structuredContent }) => {
          const data = structuredContent as
            { result?: { tasks: Task[] } } | undefined;

          return threadsOf(data?.result?.tasks ?? []);
        })
        .catch(() => [])
        .then((threads) => {
          if (frame.current === iframe) setLiveThreads(threads);
        });
    }

    const call = async (name: string, args: Record<string, unknown> = {}) => {
      // Fixture service tools run the real service code on the Vite server.
      let served = "browser fixtures";
      let result;

      if (client) {
        served = "service";
        await connected;

        result = (await client.callTool({
          name,
          arguments: args,
          _meta: codexMeta(settings),
        })) as CallToolResult;
      } else if (FIXTURE_SERVICE_TOOLS.includes(name)) {
        served = "fixture service";
        result = await fixtureServiceCall(name, args);
      } else {
        const input =
          name === "app_get_panel_context" &&
          acceptsHostDirectory(args, settings.threadId)
            ? { ...fixtureLaunchArgs(settings), ...args }
            : args;

        result = fixtureCall(name, input, {
          parentApproval,
          ...fixtureOptions(settings),
          ...projectEdits.current,
        });
      }

      if (source === "fixtures" && settings.slowAsyncReads) {
        await delayFixtureRead(name);
      }

      if (frame.current !== iframe) return result;

      if (source === "fixtures" && !result.isError) {
        const edits = fixtureProjectEdit(
          projectEdits.current,
          name,
          result.structuredContent?.result,
        );

        if (edits) applyEdits(edits);
      }

      record(
        result.isError ? "tool error" : "tool",
        inspectToolCall(name, served, args, result),
      );

      return result;
    };

    const next = connectPanel(iframe, "./panel.html", {
      name: "Panel dev host",
      capabilities,
      hostContext: hostContext(settings),
      callTool: call,
      // Codex renders the panel as the result of its launch tool.
      launch: () =>
        call(
          !task && launch === "global"
            ? "app_open_subagent_platform_global"
            : "open_subagent_platform",
          source === "live" ? {} : fixtureLaunchArgs(settings, task),
        ),
      record,
      onDisplayMode: (mode) => update({ displayMode: mode }),
      onHeight: setHeight,
    });

    bridge.current = next;

    return () => {
      bridge.current = undefined;
      void next.close();
      void client?.close();
    };
    // sessionKey covers every setting fixed at initialization; the rest is
    // pushed as host context below, so other changes must not relaunch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey]);

  useEffect(() => {
    bridge.current?.setHostContext(hostContext(settings));
    // Only these settings are part of the host context.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, displayMode, styles]);

  const changeSurface = (next: boolean) => {
    const params = new URLSearchParams(location.search);
    const selected = source === "fixtures" ? (params.get("dw_task") ?? "") : "";

    updateLink(
      {
        surface: next ? CLAUDE_CODE : "",
        ...(selected && {
          data: "fixtures",
          launch: "task",
          display: "fullscreen",
        }),
      },
      !selected,
    );

    if (selected) update({ source: "fixtures", displayMode: "fullscreen" });
    setTask(selected);
    setClaude(next);
    setLog([]);

    if (activeInspectorTab === "icon-catalog") {
      setActiveInspectorTab("bridge-log");
    }
  };

  const changeTask = (id: string, scope = launch) => {
    updateLink(
      {
        dw_task: id,
        launch: id ? "task" : scope,
        ...(id && { display: "fullscreen", data: "fixtures" }),
      },
      true,
    );

    setTask(id);
    update({ launch: scope, ...(id && { displayMode: "fullscreen" }) });
  };

  const inline = !claude && displayMode === "inline";
  const knownThreads = source === "live" ? liveThreads : fixtureThreads;

  return (
    <div
      className={`host${settings.showInspector ? " inspector-open" : " inspector-closed"}`}
    >
      <HostToolbar
        claude={claude}
        onSurface={changeSurface}
        task={task}
        onTask={changeTask}
        knownThreads={knownThreads}
        settings={currentSettings}
        update={update}
        relaunch={() => setSession((n) => n + 1)}
      />
      <main className="stage">
        <div
          className={`frame ${inline ? "inline" : "fullscreen"}`}
          style={
            {
              "--frame-width":
                settings.width === "fill" ? "100%" : `${settings.width}px`,
              "--inline-frame-height": `${height}px`,
            } as CSSProperties
          }
        >
          {claude ? (
            <ClaudePreview
              key={sessionKey}
              settings={currentSettings}
              task={task}
              record={record}
              onEdits={applyEdits}
            />
          ) : (
            <iframe ref={frame} key={sessionKey} title="Delegated Work" />
          )}
        </div>
      </main>
      <Inspector
        claude={claude}
        task={task}
        session={session}
        settings={currentSettings}
        update={update}
        resetProjects={resetProjects}
        log={log}
        clearLog={() => setLog([])}
        activeInspectorTab={activeInspectorTab}
        setActiveInspectorTab={setActiveInspectorTab}
      />
    </div>
  );
}
