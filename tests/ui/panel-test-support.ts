import assert from "node:assert/strict";

import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, Fragment } from "react";
import { describe, expect, test, vi, type TestContext } from "vitest";

import { composeHeldView } from "../../dev/panel/scenarios/view-tools.ts";
import { decodeEventEnvelope } from "../../src/core/shared/events/decode.ts";
import {
  panelSettingsDefaults,
  type PanelSettings,
} from "../../src/core/shared/settings/settings-schema.ts";
import {
  windowActivity,
  windowTurnActivity,
} from "../../src/core/shared/tasks/activity/activity-tail.ts";
import type { PendingTaskUpdates } from "../../src/core/shared/tasks/conversation/parent-updates.ts";
import { AppShell } from "../../src/panel/app/app-shell.tsx";
import { ControllerContext } from "../../src/panel/app/state/controller-context.tsx";
import {
  task as controllerTask,
  defaults,
} from "../../src/panel/app/state/controller-test-harness.ts";
import { Controller } from "../../src/panel/app/state/controller.ts";
import type {
  HostState,
  Project,
  SaveResult,
  SettingsDocument,
  Task,
  Transport,
  TransportEvents,
} from "../../src/panel/app/state/types.ts";
import { ProjectsPage } from "../../src/panel/features/projects/projects-page.tsx";
import { SettingsPage } from "../../src/panel/features/settings/settings-page.tsx";
import { SKIPPED_ANSWER } from "../../src/panel/features/tasks/controls/question-answers.ts";
import { TaskInspector } from "../../src/panel/features/tasks/inspector/task-inspector.tsx";
import { TaskFilters } from "../../src/panel/features/tasks/list/task-filters.tsx";
import { TaskList } from "../../src/panel/features/tasks/list/task-list.tsx";
import { DialogHost } from "../../src/panel/shared/dialogs/dialog-host.tsx";
import { decodePanelToolResult } from "../../src/panel/transports/event-decoding.ts";

// UI primitives read browser capabilities at module initialization.
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
  configurable: true,
  writable: true,
  value: true,
});

// jsdom has no layout or native scrolling.
Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
  configurable: true,
  value() {},
});

if (typeof window.ResizeObserver !== "function") {
  Object.defineProperty(window, "ResizeObserver", {
    configurable: true,
    value: class {
      constructor(private readonly callback: ResizeObserverCallback) {}

      observe(target: Element) {
        const contentRect = target.getBoundingClientRect();

        const size = {
          inlineSize: contentRect.width,
          blockSize: contentRect.height,
        };

        const entry = {
          target,
          contentRect,
          borderBoxSize: [size],
          contentBoxSize: [size],
          devicePixelContentBoxSize: [size],
        } as ResizeObserverEntry;

        this.callback([entry], this);
      }

      unobserve(_target: Element) {}
      disconnect() {}
    },
  });
}

// assert.equal(element, null) diffs the whole jsdom object graph on failure,
// which never finishes and starves waitFor's timeout.
export function assertAbsent(element: Element | null) {
  expect(element).toBeNull();
}

export function task(id = "one", repository = "/repo/a"): Task {
  return {
    ...controllerTask(id, repository),
    revision: "feature",
    title: "Review authentication",
    description: "Review authentication and report relevant findings.",
  };
}

/** Wait for a single task submission and return the recorded call. */
export function startedTask(transport: FakeTransport) {
  return waitFor(() => {
    const starts = transport.callsFor("start_task");
    expect(starts).toHaveLength(1);
    const [call] = starts;
    assert.ok(call);

    return call;
  });
}

export class FakeTransport implements Transport {
  embedded = true;
  /** Set when a test sends drafts through `events.draft`. */
  watch?: () => void;
  events!: TransportEvents;
  tasks = [task()];
  settings = defaults;
  /** The events a view's Activity windows and tallies. */
  taskEvents: Record<string, unknown>[] = [];
  /** A view's Chat items. */
  chat: Record<string, unknown>[] = [];
  folderTrustRevision?: string;
  handlers: Record<string, (args: Record<string, unknown>) => unknown> = {};
  projects: Project[] = [{ repository: "/repo/a", kind: "repository" }];
  workers = [
    {
      provider: "claude",
      profiles: ["reviewer"],
      capabilities: { cost_budget: true },
    },
    {
      provider: "fixture",
      profiles: ["reviewer"],
      capabilities: { cost_budget: false },
    },
  ];

  calls: { name: string; args: Record<string, unknown> }[] = [];
  shared: Record<string, unknown>[] = [];
  messages: string[] = [];
  /** A view's pending update tasks. */
  pendingUpdates: PendingTaskUpdates[] = [];
  /** A view's panel settings. */
  panelSettings: PanelSettings = panelSettingsDefaults;
  callsFor(tool: string) {
    return this.calls.filter(({ name }) => name === tool);
  }

  async share(data: Record<string, unknown>) {
    this.shared.push(data);
  }

  host: HostState = {
    canSend: false,
    canShare: false,
    canExpand: true,
    canOpenFiles: false,
    displayMode: "fullscreen",
  };

  expandCalls = 0;
  async connect(events: TransportEvents) {
    this.events = events;
    events.host(this.host);
  }

  async saveFile(): Promise<SaveResult> {
    return "unsupported";
  }

  async expand() {
    this.expandCalls++;
    this.setDisplayMode("fullscreen");
  }

  /** Changes the display mode, as the host does on its own. */
  setDisplayMode(displayMode: HostState["displayMode"]) {
    this.host = { ...this.host, displayMode };
    this.events.host(this.host);
  }

  async tool<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    this.calls.push({ name, args });

    const handler = this.handlers[name];
    if (handler) return decodePanelToolResult<T>(name, await handler(args));

    if (name === "app_wait_for_updates") {
      // A read at once returns the view. One that waits holds as if nothing changes.
      if (!args.view || (args.after !== undefined && args.wait_ms)) {
        return new Promise<T>(() => {});
      }

      const view = await composeHeldView(args.view, (part, partArgs) => {
        if (part === "settings") return this.panelSettings;
        if (part === "projects") return this.tool("list_projects");
        if (part === "list") return this.tool("app_list_tasks", partArgs);

        if (part === "chat") {
          return { items: this.chat, next_cursor: this.taskEvents.length };
        }

        if (part === "pending") return { tasks: this.pendingUpdates };

        return windowActivity(
          this.decodedEvents(),
          Number(partArgs.after ?? 0),
        );
      });

      view.folder_trust_revision = this.folderTrustRevision;

      return decodePanelToolResult<T>(name, { revision: "boot:1", view });
    }

    if (name === "app_get_turn_activity") {
      return decodePanelToolResult<T>(
        name,
        windowTurnActivity(this.decodedEvents(), Number(args.turn)),
      );
    }

    const values: Record<string, unknown> = {
      get_panel_context: { panel_scope: { conversation_id: null } },
      list_projects: this.projects,
      list_workers: this.workers,
      app_list_tasks: { tasks: this.tasks },
      get_settings: { values: this.settings },
      start_task: this.tasks[0],
      respond: {},
    };

    assert.ok(name in values, `Unexpected tool ${name}`);

    return decodePanelToolResult<T>(name, values[name]);
  }

  /**
   * Activity fixtures can be large, so they decode only for reads that
   * request activity, as the service does.
   */
  private decodedEvents() {
    return this.taskEvents.map(decodeEventEnvelope);
  }

  async send(message: string) {
    this.messages.push(message);
  }

  dispose() {}
}

export async function setup(
  t: TestContext,
  configure?: (transport: FakeTransport) => void,
  options: {
    wide?: boolean;
    scoped?: boolean;
    conversation?: string;
    displayMode?: HostState["displayMode"];
    start?: boolean;
    view?:
      | "settings"
      | "delegate"
      | "dialogs"
      | "projects"
      | "inspector"
      | "task-list";
  } = {},
) {
  const transport = new FakeTransport();

  if (options.displayMode) transport.host.displayMode = options.displayMode;
  configure?.(transport);

  if (options.conversation) {
    transport.tasks = transport.tasks.map((task) => ({
      ...task,
      conversation_id: options.conversation,
    }));
  }

  const controller = new Controller(transport, {
    hidden: () => false,
    wide: () => options.wide ?? true,
  });

  const restorePanelGeometry = mockPanelGeometry();

  t.onTestFinished(() => {
    cleanup();
    controller.dispose();
    restorePanelGeometry();
  });

  if (options.scoped || options.conversation) {
    controller.applyScope(
      {
        panel_scope: {
          conversation_id: options.conversation ?? null,
          repository: "/repo/a",
        },
      },
      false,
    );
  }

  if (options.start !== false) await controller.start();
  if (options.view === "settings") await controller.settings();
  if (options.view === "delegate") await controller.delegate();
  if (options.view === "projects") controller.manageProjects();

  const views = {
    settings: SettingsPage,
    delegate: DialogHost,
    dialogs: DialogHost,
    projects: ProjectsHarness,
    inspector: InspectorHarness,
    "task-list": TaskListHarness,
  };

  function Harness() {
    return createElement(
      ControllerContext.Provider,
      { value: controller },
      createElement(options.view ? views[options.view] : AppShell),
    );
  }

  await act(async () => {
    render(createElement(Harness));
  });

  // Tests await each action, so keystrokes need no macrotask between them.
  const user = userEvent.setup({ document, delay: null });

  if (options.view === "settings") {
    await waitFor(() =>
      expect(controller.getSnapshot().dialog?.kind).toBe("settings"),
    );
  }

  return { controller, transport, user };
}

function ProjectsHarness() {
  return createElement(
    Fragment,
    null,
    createElement(ProjectsPage),
    createElement(DialogHost),
  );
}

function InspectorHarness() {
  return createElement(
    Fragment,
    null,
    createElement(TaskInspector),
    createElement(DialogHost),
  );
}

function TaskListHarness() {
  return createElement(
    Fragment,
    null,
    createElement(TaskFilters),
    createElement(TaskList),
  );
}

function mockPanelGeometry() {
  const offsetWidth = vi
    .spyOn(HTMLElement.prototype, "offsetWidth", "get")
    .mockImplementation(function (this: HTMLElement) {
      if (this.id === "task-rail-panel") return 245;
      if (this.id === "task-inspector-panel") return 755;

      return this.hasAttribute("data-separator") ? 4 : 0;
    });

  const clientWidth = vi
    .spyOn(HTMLElement.prototype, "clientWidth", "get")
    .mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-group") ? 1004 : this.offsetWidth;
    });

  const getBoundingClientRect = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute("data-group")) return new DOMRect(0, 0, 1004, 600);
      if (this.id === "task-rail-panel") return new DOMRect(0, 0, 245, 600);

      if (this.hasAttribute("data-separator")) {
        return new DOMRect(245, 0, 4, 600);
      }

      if (this.id === "task-inspector-panel") {
        return new DOMRect(249, 0, 755, 600);
      }

      return new DOMRect(0, 0, 0, 0);
    });

  return () => {
    offsetWidth.mockRestore();
    clientWidth.mockRestore();
    getBoundingClientRect.mockRestore();
  };
}

export async function selectOption(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  option: string | RegExp,
  multiple = false,
) {
  const trigger = screen.getByRole("combobox", { name: label });

  await waitFor(() =>
    assert.equal(
      (trigger as HTMLButtonElement | HTMLInputElement).disabled,
      false,
    ),
  );

  await user.click(trigger);
  await user.click(await screen.findByRole("option", { name: option }));
  if (multiple) await user.keyboard("{Escape}");

  await waitFor(() =>
    assert.equal(trigger.getAttribute("aria-expanded"), "false"),
  );
}

export async function openAdvancedTask(
  user: ReturnType<typeof userEvent.setup>,
) {
  await user.click(
    screen.getByRole("button", { name: "More ways to start a task" }),
  );

  await user.click(
    await screen.findByRole("menuitem", { name: /Advanced task…/ }),
  );
}

export function selectedProjectPath() {
  const project = screen.getByRole("combobox", { name: "Project" });

  return project.querySelector(".select-value-description")?.textContent ?? "";
}

/** Fill incidental text with one input event. Keyboard tests use user.type. */
export async function pasteText(
  user: ReturnType<typeof userEvent.setup>,
  field: Element,
  text: string,
) {
  await user.click(field);
  await user.paste(text);
}

export async function enterTask(
  user: ReturnType<typeof userEvent.setup>,
  description: string,
) {
  await pasteText(user, screen.getByLabelText("Description"), description);
}

/** Page-local settings cases do not need the retained Tasks page. */
export function setupSettings(
  t: TestContext,
  configure: (transport: FakeTransport) => void,
) {
  return setup(t, configure, { view: "settings" });
}

/** Form-local cases keep the real modal without the unrelated Tasks page. */
export function setupDelegate(
  t: TestContext,
  configure?: (transport: FakeTransport) => void,
) {
  return setup(t, configure, { view: "delegate" });
}

/** Project-local cases keep their real dialogs without the retained Tasks page. */
export function setupProjects(
  t: TestContext,
  configure?: (transport: FakeTransport) => void,
) {
  return setup(t, configure, { view: "projects" });
}

/** Inspector-local cases retain evidence tabs, chat controls and real dialogs. */
export function setupInspector(
  t: TestContext,
  configure?: (transport: FakeTransport) => void,
) {
  return setup(t, configure, { view: "inspector" });
}

// Serves a settings document and records updates without applying them.
// Values and defaults hold only the settings the sections show.
export function serveSettings(
  transport: FakeTransport,
  document: Pick<SettingsDocument, "sections"> & {
    values?: Record<string, unknown>;
    defaults?: Record<string, unknown>;
  },
) {
  transport.handlers.update_settings = () => ({ values: {} });

  transport.handlers.get_settings = () => ({
    schema: { type: "object", properties: {} },
    values: { task: { provider: "claude" } },
    defaults: {},
    ...document,
  });
}

export const budgetRow = {
  kind: "budget" as const,
  path: "task.budget.max_cost_usd",
  label: "Cost limit",
  unit: "USD",
  min: 0.01,
};

export {
  act,
  assert,
  describe,
  screen,
  SKIPPED_ANSWER,
  test,
  vi,
  waitFor,
  within,
};
