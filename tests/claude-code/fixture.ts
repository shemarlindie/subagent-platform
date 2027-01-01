import type { On } from "claude-code";
import { mock, type Engine } from "claude-code/testing";

import type { TurnChanges } from "../../src/core/shared/changes/turn-changes.ts";
import type { ReviewGroup } from "../../src/core/shared/projects/project-review.ts";
import type { ChatMessage } from "../../src/core/shared/tasks/conversation/chat.ts";
import type { ReadChange } from "../../src/core/shared/tasks/conversation/unread.ts";
import type { TaskDeletionPreview } from "../../src/core/shared/tasks/deletion-contract.ts";
import type { PanelTask } from "../../src/core/shared/tasks/task-list.ts";
import type { ViewRequest } from "../../src/panel/app/state/panel-view.ts";

const repository = "/demo/project";
const thread = "fixture";
const timestamp = "2026-01-01T00:00:00Z";

const target = { id: "audit", title: "Audit", repository };

const task = {
  ...target,
  workspace: repository,
  provider: "codex",
  worker_profile: "reviewer",
  conversation_id: thread,
  status: "completed",
  turn: 1,
  created_at: timestamp,
  queue: [],
  pending_steers: [],
  budget: {},
};

const root = "root-session";

const session = {
  id: root,
  provider: task.provider,
  resources: [],
  tree: { root, children: ["child-session"] },
};

/** A desktop pane with one unread task. */
export async function openPane($: Engine, on: On) {
  const clock = mock.clock(on, { now: Date.parse(timestamp) });
  mock.store(on);
  on("session.start", (_, event) => ({ cwd: event.cwd }));
  on("env.set", () => ({ value: {} }));
  on("session.id", () => ({ value: thread }));
  on("command.register", () => ({ value: { command: "delegated-work" } }));
  on("tool.register", () => ({ value: { tool: "open_panel" } }));
  on("ui.open", () => ({ value: { isPlaced: true } }));
  on("ui.log", () => ({ value: undefined }));
  on("ui.toast", () => ({ value: undefined }));
  on("ui.scroll", () => ({}));

  const messages: ChatMessage[] = [];
  const reads: number[] = [];
  const reviews: ReviewGroup[] = [];
  const answers: Record<string, unknown>[] = [];
  const otherTasks: Partial<PanelTask>[] = [];

  function reply(text: string, changes?: TurnChanges) {
    const event_id = messages.length + 1;
    const id = "reply-" + event_id;

    messages.push({
      kind: "message",
      id,
      event_id,
      message: {
        id,
        event_id,
        timestamp,
        turn: event_id,
        from: "worker",
        kind: "reply",
        text,
        changes,
      },
    });
  }

  reply("First report");

  type Update = { wait_ms?: number; view: ViewRequest["args"] };

  async function update(args: Update) {
    if (args.wait_ms) await clock.sleep(100);
    const through = reads.at(-1) ?? 0;
    const { chat, list } = args.view;

    if (list.conversation_id !== thread || list.project !== undefined) {
      throw Error(
        "Expected the whole conversation, independent of the project filter",
      );
    }

    const audit = {
      ...task,
      turn: messages.length,
      ...(through < messages.length && {
        unread: true,
        read_through: through,
        last_activity: messages.length,
      }),
    };

    return {
      revision: `fixture:${messages.length}:${otherTasks.length}:${reviews.length}`,
      view: {
        settings: {},
        projects: [{ repository, kind: "repository" }],
        project_reviews: reviews,
        pending: { tasks: [] },
        list: {
          tasks: [audit, ...otherTasks.map((row) => ({ ...task, ...row }))],
        },
        ...(chat && {
          chat: {
            items: messages.slice(chat.after),
            next_cursor: messages.length,
          },
        }),
        activity: { events: [] },
      },
    };
  }

  const removal: { available: boolean; submitted: Record<string, unknown>[] } =
    { available: true, submitted: [] };

  async function preview(
    includeSession: boolean,
  ): Promise<TaskDeletionPreview> {
    await clock.sleep(100);
    const { available } = removal;

    return {
      tasks: [includeSession && available ? { ...target, session } : target],
      includeSession,
      sessionDeletion: { available },
      ...((!includeSession || available) && {
        confirmation: (includeSession ? "a" : "b").repeat(64),
      }),
    };
  }

  const approvals: Record<string, unknown>[] = [];

  async function respond(name: string, args: Record<string, unknown>) {
    switch (name) {
      case "get_panel_context":
        return { panel_scope: { conversation_id: thread, repository } };
      case "list_workers":
        return [];
      case "app_wait_for_updates":
        return update(args as Update);

      case "app_set_review_servers": {
        const [review] = reviews;
        if (!review) throw Error("Missing pending review");
        review.servers_off = !args.servers;

        return {};
      }

      case "app_respond":
        answers.push(args);

        return {};
      case "app_register_project":
        approvals.push(args);

        return { repository: args.repository, kind: "repository" };

      case "set_tasks_read": {
        const [change] = args.changes as ReadChange[];

        if (change?.task_id !== task.id || !change.read) {
          throw Error("Expected to mark the open task read");
        }

        const through = change.event_id;
        reads.push(through);

        return {
          tasks: [
            {
              task_id: task.id,
              unread: false,
              through,
            },
          ],
          skipped: [],
        };
      }

      case "app_get_task_file_path":
        return { path: `${repository}/${String(args.path)}` };
      case "app_preview_task_deletion":
        return preview(args.delete_agent_task === true);
      case "app_delete_tasks":
        removal.submitted.push(args);

        return {};
      case "app_record_timing":
        return {};
      default:
        throw Error("Unexpected pane call " + name);
    }
  }

  on("mcp.call", async (_, event) => {
    const { name, args } = event.args;
    const result = await respond(String(name), args as Record<string, unknown>);

    return {
      value: {
        isError: false,
        content: [{ type: "text", text: JSON.stringify({ result }) }],
      },
    };
  });

  await $.session.start({
    cwd: repository,
    surface: "desktop",
    isInteractive: true,
  });

  await $.command.run({
    command: "delegated-work",
    args: "",
    origin: { kind: "composer" },
    presentation: { isFullscreen: true, columns: 62 },
  });

  const ui = await $.ui.mount({
    plugin: "subagent-platform",
    component: "Pane",
    surface: "desktop",
    requestId: "delegated-work",
    props: {
      title: "Delegated Work",
      isFocused: true,
      bodyColumns: 62,
      view: {},
      scroll: { offset: 0, bodyRows: 44 },
      placement: "dock",
    },
    viewport: { columns: 62, rows: 44, isFullscreen: true },
  });

  async function waitFor(
    key: string,
    ready?: (props: Record<string, unknown>) => boolean,
  ) {
    for (let i = 0; i < 40; i++) {
      const node = await ui.find({ key });
      if (node && (!ready || ready(node.props))) return;
      await clock.advance(50);
    }

    const buttons = await ui.findAll({ type: "Button" });
    const keys = buttons.map((button) => button.key).join(", ");
    throw Error(`Timed out waiting for ${key}. Buttons: ${keys}`);
  }

  async function press(key: string) {
    await waitFor(key);
    await ui.press({ key });
  }

  function scroll(by: number) {
    return $.ui.scroll({
      requestId: "delegated-work",
      component: "Pane",
      origin: { kind: "person" },
      by,
      offset: by > 0 ? 10 : 2,
      contentRows: 54,
      bodyRows: 44,
    });
  }

  return {
    ui,
    press,
    waitFor,
    reply,
    reads,
    scroll,
    removal,
    approvals,
    otherTasks,
    reviews,
    answers,
  };
}
