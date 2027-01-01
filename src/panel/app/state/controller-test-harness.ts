// Test-only Controller harness. The source-boundaries lint rule and the panel
// build reject production imports of `*-test-harness` modules.
import assert from "node:assert/strict";

import { onTestFinished } from "vitest";

import { composeHeldView } from "../../../../dev/panel/scenarios/view-tools.ts";
import {
  panelSettingsDefaults,
  settingsDefaults,
} from "../../../core/shared/settings/settings-schema.ts";
import type {
  ReadChange,
  ReadResult,
} from "../../../core/shared/tasks/conversation/unread.ts";
import { decodePanelToolResult } from "../../transports/event-decoding.ts";
import { Controller } from "./controller.ts";
import type {
  PanelData,
  Task,
  TaskList,
  Transport,
  TransportEvents,
  UiStatePersistence,
} from "./types.ts";

export function deferred<T>() {
  return Promise.withResolvers<T>();
}

export const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

/** Start a refresh and release its list later, using the original rows by default. */
export async function holdList(
  controller: Controller,
  transport: FakeTransport,
) {
  const tasks = transport.tasks;
  const list = transport.holdNext<TaskList>("app_list_tasks");
  const refresh = controller.refresh();
  await list.started;

  return (rows = tasks) => {
    list.resolve({ tasks: rows });

    return refresh;
  };
}

/** Claude as list_workers returns it. */
export const claudeWorker = (ready: boolean) => ({
  provider: "claude",
  profiles: ["reviewer"],
  capabilities: {},
  readiness: ready
    ? { ready, details: {} }
    : {
        ready,
        message: "Claude is signed out",
        details: { problem: "signed_out" },
      },
});

export const defaults = settingsDefaults("claude");

export function task(
  id: string,
  repository = "/repo/a",
  conversation_id?: string,
): Task {
  return {
    id,
    repository,
    conversation_id,
    revision: "HEAD",
    provider: "claude",
    worker_profile: "reviewer",
    title: "Review",
    description: "Review",
    workspace_strategy: "worktree",
    budget: { max_cost_usd: null },
    owner: "owner",
    status: "running",
    created_at: "",
    updated_at: "",
    created_by: "user",
    pending_steers: [],
    queue: [],
    turn: 1,
    runtime_ms: 0,
  };
}

const viewReads: Record<string, string> = {
  projects: "list_projects",
  list: "app_list_tasks",
};

type Poll = {
  after?: string;
  draft?: { task_id: string };
  wait_id?: string;
  replaces?: string;
};

/** The service's answer to `set_tasks_read` when nothing newer has arrived. */
export const readResult = (args: Record<string, unknown>): ReadResult => ({
  tasks: (args.changes as ReadChange[]).map(({ task_id, read, event_id }) => ({
    task_id,
    unread: !read,
    through: read ? event_id : (event_id ?? 1) - 1,
  })),
  skipped: [],
});

export class FakeTransport implements Transport {
  embedded = true;
  initialConversation?: Transport["initialConversation"];
  watch?: () => void;
  send?: Transport["send"];
  events!: TransportEvents;
  calls: { name: string; args: Record<string, unknown> }[] = [];
  watches = 0;
  disposals = 0;
  connectGate?: Promise<void>;
  tasks: Task[] = [];
  context: PanelData = { panel_scope: { conversation_id: null } };
  projects = [{ repository: "/repo/a", kind: "repository" }];
  handler?: (name: string, args: Record<string, unknown>) => unknown;
  shared: Record<string, unknown>[] = [];
  /** The revision views return. */
  revision = "boot:1";

  argsFor(tool: string) {
    return this.calls
      .filter(({ name }) => name === tool)
      .map(({ args }) => args);
  }

  /** Includes list reads made while composing an update view. */
  get taskListReads() {
    return this.argsFor("app_list_tasks");
  }

  /** Includes immediate view and draft reads as well as long polls. */
  get updateReads() {
    return this.argsFor("app_wait_for_updates");
  }

  get polls(): Poll[] {
    return this.updateReads.filter((args) => args.wait_ms);
  }

  /** Signals when the next call starts and lets the test supply its result. */
  holdNext<T>(tool: string) {
    const started = deferred<void>();
    const { promise, resolve, reject } = deferred<T>();

    this.handler = (name) => {
      if (name !== tool) return undefined;
      this.handler = undefined;
      started.resolve();

      return promise;
    };

    return { started: started.promise, resolve, reject };
  }

  async connect(events: TransportEvents) {
    this.events = events;
    await this.connectGate;
  }

  async saveFile() {
    return "unsupported" as const;
  }

  async tool<T>(
    name: string,
    args: Record<string, unknown> = {},
    signal?: AbortSignal,
  ): Promise<T> {
    this.calls.push({ name, args });
    const answer = this.handler?.(name, args);

    if (answer !== undefined) {
      return decodePanelToolResult<T>(name, await Promise.resolve(answer));
    }

    if (name === "app_wait_for_updates") {
      // Only a wait for changes since the current revision stays open.
      if (args.wait_ms && args.after === this.revision) {
        return new Promise<T>((_, reject) =>
          signal?.addEventListener("abort", () => reject(new Error("Aborted"))),
        );
      }

      // The list and projects come from their tools. Tests hold or replace
      // another part through `view.<part>`.
      const view = args.view
        ? await composeHeldView(args.view, (part, partArgs) =>
            this.tool(viewReads[part] ?? `view.${part}`, partArgs),
          )
        : undefined;

      return decodePanelToolResult<T>(name, {
        revision: this.revision,
        view,
        ...(args.draft ? { draft: null, running: true } : {}),
      });
    }

    const values: Record<string, unknown> = {
      get_panel_context: this.context,
      list_projects: this.projects,
      list_workers: [
        { provider: "claude", profiles: ["reviewer"], capabilities: {} },
      ],
      app_list_tasks: { tasks: this.tasks },
      "view.activity": { events: [] },
      app_record_timing: {},
      "view.chat": { items: [], next_cursor: 0 },
      "view.pending": { tasks: [] },
      "view.settings": panelSettingsDefaults,
      get_message: { message: { id: "parent_1" } },
      get_settings: { values: defaults },
    };

    assert.ok(name in values, `Unexpected tool ${name}`);

    return decodePanelToolResult<T>(name, values[name]);
  }

  async share(data: Record<string, unknown>) {
    this.shared.push(data);
  }

  streamUpdates() {
    this.watch = () => this.watches++;
  }

  dispose() {
    this.disposals++;
  }
}

/**
 * Create a panel and dispose it when the test finishes.
 * To release held reads after disposal, register their cleanup before calling setup.
 */
export function setup(wide = false, persistence?: UiStatePersistence) {
  const transport = new FakeTransport();

  const visibility = new Set<() => void>();

  const environment = {
    hidden: () => false,
    wide: () => wide,
    onVisibilityChange(listener: () => void) {
      visibility.add(listener);

      return () => visibility.delete(listener);
    },
    /** Shows or hides the panel and tells the controller, as the browser does. */
    setHidden(hidden: boolean) {
      environment.hidden = () => hidden;
      for (const listener of visibility) listener();
    },
  };

  const controller = new Controller(transport, environment, persistence);
  onTestFinished(() => controller.dispose());

  async function startWithSharing() {
    await controller.start();
    transport.events.host({ ...controller.getSnapshot().host, canShare: true });
  }

  return { transport, controller, environment, startWithSharing };
}
