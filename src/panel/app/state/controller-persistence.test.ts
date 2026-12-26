import assert from "node:assert/strict";

import { test } from "vitest";

import {
  defaults,
  deferred,
  flush,
  setup,
  task,
} from "./controller-test-harness.ts";
import { chatDigest } from "./persistence/persisted-dialogs.ts";
import { effectiveFilter, visibleTasks } from "./selectors.ts";
import type { UiStatePersistence } from "./types.ts";

function setupWithViewState(initial: UiStatePersistence["initial"]) {
  const saved: UiStatePersistence["initial"][] = [];

  const { controller, transport } = setup(true, {
    initial,
    save: (state) => saved.push(state),
  });

  return { controller, transport, saved };
}

test("a restored chat task opens without overriding the approved chat folder", async () => {
  const { controller, transport, saved } = setupWithViewState({
    view: { repository: "/repo/b", selected: "b", tab: "details" },
  });

  transport.projects.push({ repository: "/repo/b", kind: "repository" });

  transport.tasks = [
    task("a", "/repo/a", "chat"),
    task("b", "/repo/b", "chat"),
  ];

  controller.applyScope(
    {
      panel_scope: { conversation_id: "chat", repository: "/repo/a" },
      tasks: transport.tasks,
    },
    false,
  );

  await controller.start();
  const state = controller.getSnapshot();
  assert.equal(state.selected, "b");
  assert.equal(state.tab, "details");
  assert.equal(state.repository, "/repo/a");
  assert.equal(saved.at(-1)?.view.repository, undefined);
});

test("browser view state seeds the first render, restores a task, and persists list navigation", async () => {
  const { controller, transport, saved } = setupWithViewState({
    view: {
      repository: "/repo/b",
      selected: "b",
      filter: "active",
      search: "Migrate",
      tab: "details",
    },
  });

  transport.projects = [
    { repository: "/repo/a", kind: "repository" },
    { repository: "/repo/b", kind: "repository" },
  ];

  const selectedTask = task("b", "/repo/b");
  selectedTask.title = "Migrate config";
  transport.tasks = [task("a", "/repo/a"), selectedTask];

  assert.equal(controller.getSnapshot().filter, "active");
  assert.equal(controller.getSnapshot().search, "Migrate");
  assert.equal(controller.getSnapshot().tab, "details");

  await controller.start();

  assert.equal(controller.getSnapshot().repository, "/repo/b");
  assert.equal(controller.getSnapshot().selected, "b");
  assert.equal(controller.getSnapshot().filter, "active");
  assert.equal(controller.getSnapshot().search, "Migrate");
  assert.equal(controller.getSnapshot().tab, "details");

  assert.deepEqual(
    // The first view confirms the project, and the next reads its tasks.
    transport.calls.findLast((call) => call.name === "app_list_tasks")?.args,
    // An archived restored task still opens.
    {
      conversation_id: null,
      project: "/repo/b",
      include: ["b"],
      // A restored search pages the read completed tasks it matches.
      read_completed: "page",
      search: "Migrate",
    },
  );

  controller.selection.back();

  assert.deepEqual(saved.at(-1), {
    view: {
      repository: "/repo/b",
      filter: "active",
      search: "Migrate",
      browsing: true,
    },
  });

  controller.setSearch("Changed");
  assert.equal(saved.at(-1)?.view.search, "Changed");
});

test("opening the composer while a linked task still loads keeps it open in the linked project", async () => {
  const { controller, transport } = setupWithViewState({
    view: { repository: "/repo/b", selected: "b", tab: "details" },
  });

  const projectRead = deferred<unknown>();

  transport.handler = (name) =>
    name === "list_projects" ? projectRead.promise : undefined;

  transport.tasks = [task("b", "/repo/b")];

  const started = controller.start();
  await flush();
  controller.newTasks.open();
  assert.ok(controller.getSnapshot().newTask);

  projectRead.resolve([{ repository: "/repo/b", kind: "repository" }]);
  await started;
  await flush();

  assert.equal(controller.getSnapshot().repository, "/repo/b");
  assert.ok(controller.getSnapshot().newTask);
  assert.equal(controller.getSnapshot().selected, undefined);
});

test("settings section preference persists separately from dialog drafts", async () => {
  const { controller, saved } = setupWithViewState({ view: {} });

  await controller.start();

  controller.dialogs.saveSettingsSection("models");

  assert.equal(saved.at(-1)?.lastSettingsSection, "models");
  assert.equal(saved.at(-1)?.dialogs, undefined);

  const latest = saved.at(-1);
  assert.ok(latest);

  const { controller: restored } = setupWithViewState(latest);
  assert.equal(restored.dialogs.lastSettingsSection(), "models");
});

test("restores saved dialogs in order and removes each deliberate close", async () => {
  const { controller, transport, saved } = setupWithViewState({
    view: { selected: "task-1" },
    dialogs: [
      {
        kind: "project",
        repository: "/repo/draft",
        draft: { repository: "/repo/draft" },
      },
      {
        kind: "handoff",
        taskId: "task-1",
        target: { kind: "file", path: "src/auth.ts" },
        draft: { message: "continue the migration" },
      },
    ],
  });

  transport.tasks = [task("task-1")];

  await controller.start();
  const handoff = controller.getSnapshot().dialog;
  assert.equal(handoff?.kind, "handoff");
  if (handoff?.kind !== "handoff") throw new Error("Expected targeted handoff");
  assert.deepEqual(handoff.target, { kind: "file", path: "src/auth.ts" });

  assert.deepEqual(controller.dialogs.draft("handoff"), {
    message: "continue the migration",
  });

  controller.dialogs.saveDraft("handoff", { message: "updated draft" });

  assert.deepEqual(saved.at(-1)?.dialogs?.at(-1)?.draft, {
    message: "updated draft",
  });

  controller.dismiss();
  assert.equal(controller.getSnapshot().dialog?.kind, "project");

  assert.deepEqual(
    saved.at(-1)?.dialogs?.map(({ kind }) => kind),
    ["project"],
  );

  controller.dismiss();
  assert.equal(controller.getSnapshot().dialog, undefined);
  assert.equal(saved.at(-1)?.dialogs, undefined);
});

test("closing a restored preview immediately skips unavailable and stale dialogs beneath it", async () => {
  const current = task("task-1");

  current.pending_input = {
    id: "current-request",
    tool: "Bash",
    kind: "permission",
    input: {},
  };

  const project = {
    kind: "project" as const,
    repository: "/repo/draft",
    draft: { repository: "/repo/draft" },
  };

  const { controller, transport, saved } = setupWithViewState({
    view: { selected: current.id, page: "projects" },
    dialogs: [
      project,
      { kind: "respond", taskId: current.id, requestId: "old-request" },
      { kind: "remove-project", repository: "/repo/missing" },
      { kind: "handoff", taskId: "missing-task" },
      { kind: "file", taskId: current.id, path: "src/auth.ts" },
    ],
  });

  transport.tasks = [current];

  await controller.start();
  assert.equal(controller.getSnapshot().dialog?.kind, "file");

  controller.dismiss();

  assert.equal(controller.getSnapshot().dialog?.kind, "project");
  assert.deepEqual(controller.dialogs.draft("project"), project.draft);
  assert.deepEqual(saved.at(-1)?.dialogs, [project]);
});

for (const kind of ["settings", "delegate"] as const) {
  test(`restored ${kind} drafts survive a failed read, editing and retry`, async () => {
    const firstRead = deferred<unknown>();
    const retryRead = deferred<unknown>();
    let reads = 0;

    const field =
      kind === "settings" ? "task-worktree_branch_prefix" : "description";

    const draft = {
      [field]: "Saved unsent draft",
      ...(kind === "settings"
        ? { "task-workspace_strategy": "worktree" }
        : { revision: "feature/draft" }),
    };

    const { controller, transport, saved } = setupWithViewState({
      view: {},
      dialogs: [{ kind, draft }],
    });

    transport.handler = (name) => {
      if (name === "get_settings") {
        return reads++ === 0 ? firstRead.promise : retryRead.promise;
      }

      return undefined;
    };

    function assertReading() {
      const dialog = controller.getSnapshot().dialog;
      assert.equal(dialog?.kind, kind);

      const status =
        dialog?.kind === "settings"
          ? dialog.status
          : dialog?.kind === "delegate" && dialog.statuses.settings;

      assert.equal(status, "loading");
    }

    const starting = controller.start();
    await flush();

    assertReading();
    assert.deepEqual(controller.dialogs.draft(kind), draft);
    firstRead.reject(new Error("Settings unavailable"));
    await starting;
    await flush();

    const failed = controller.getSnapshot().dialog;

    if (failed?.kind === "settings") {
      assert.equal(failed.status, "error");
    } else {
      assert.ok(failed?.kind === "delegate");
      assert.equal(failed.statuses.settings, "error");
    }

    controller.dialogs.saveField(kind, field, "Edited while unavailable");
    if (failed?.kind === "settings") void controller.panelSettings.open();
    else controller.newTasks.retry(failed.request);
    assertReading();
    retryRead.resolve({ sections: [], values: defaults });
    await flush();

    assert.equal(controller.getSnapshot().dialog?.kind, kind);

    assert.deepEqual(controller.dialogs.draft(kind), {
      ...draft,
      [field]: "Edited while unavailable",
    });

    assert.deepEqual(saved.at(-1)?.dialogs?.at(-1)?.draft, {
      ...draft,
      [field]: "Edited while unavailable",
    });
  });
}

test("a restored filter with no matches falls back to precedence and is removed from the URL", async () => {
  const failed = task("failed");
  failed.title = "Migrate failed task";
  failed.status = "failed";
  const completed = task("completed");
  completed.title = "Migrate completed task";
  completed.status = "completed";

  const { controller, transport, saved } = setupWithViewState({
    view: { filter: "active", search: "Migrate", browsing: true },
  });

  transport.tasks = [completed, failed];

  assert.equal(controller.getSnapshot().filter, "active");

  controller.applyScope(
    {
      panel_scope: { conversation_id: null },
      panel_selection: { task_id: "host-selection", tab: "activity" },
    },
    false,
  );

  assert.equal(controller.getSnapshot().selected, undefined);
  assert.equal(controller.getSnapshot().filter, "active");
  assert.equal(controller.getSnapshot().search, "Migrate");

  await controller.start();

  assert.equal(controller.getSnapshot().filter, null);
  assert.equal(effectiveFilter(controller.getSnapshot()), "failed");

  assert.deepEqual(
    visibleTasks(controller.getSnapshot()).map((item) => item.id),
    ["failed"],
  );

  assert.equal(saved.at(-1)?.view.filter, undefined);
});

test("the file preview moves between changed files and saves where it is", async () => {
  const { controller, transport, saved } = setupWithViewState({ view: {} });
  transport.tasks = [task("task-1")];

  await controller.start();

  // Only an open file preview moves.
  controller.showChangedFile("src/b.ts");
  assert.equal(controller.getSnapshot().dialog, undefined);

  controller.open({ kind: "file", task: task("task-1"), path: "src/a.ts" });
  controller.showChangedFile("src/b.ts");

  const dialog = controller.getSnapshot().dialog;

  assert.equal(dialog?.kind === "file" && dialog.path, "src/b.ts");

  assert.deepEqual(saved.at(-1)?.dialogs, [
    { kind: "file", taskId: "task-1", path: "src/b.ts" },
  ]);
});

test("a refresh that changes nothing notifies no subscriber and saves no view state", async () => {
  const { controller, transport, saved } = setupWithViewState({ view: {} });
  transport.tasks = [task("a", "/repo/a")];

  await controller.start();
  await flush();

  const snapshot = controller.getSnapshot();
  const saves = saved.length;
  let notifications = 0;
  controller.subscribe(() => notifications++);
  await controller.refresh();

  assert.equal(controller.getSnapshot(), snapshot);
  assert.equal(notifications, 0);
  assert.equal(saved.length, saves);

  transport.tasks = [{ ...task("a", "/repo/a"), title: "Renamed" }];
  await controller.refresh();

  assert.ok(notifications > 0);
});

// Settings reopens at startup, before a real host's panel knows its chat.
test("a reloaded Settings page reopens only in the chat it was opened in", async () => {
  const stack = {
    view: {},
    dialogs: [{ kind: "settings" as const }],
    dialogChat: chatDigest("chat-a"),
  };

  async function reload(conversation: string) {
    const { controller, transport, saved } = setupWithViewState(stack);
    transport.context = { panel_scope: { conversation_id: conversation } };

    const pages = [controller.getSnapshot().page];
    controller.subscribe(() => pages.push(controller.getSnapshot().page));
    await controller.start();
    await flush();

    return { dialog: controller.getSnapshot().dialog, pages, saved };
  }

  const same = await reload("chat-a");
  assert.equal(same.dialog?.kind, "settings");
  assert.equal(same.pages.at(-1), "settings");

  const other = await reload("chat-b");
  assert.equal(other.dialog, undefined);
  assert.ok(!other.pages.includes("settings"));
  assert.equal(other.saved.at(-1)?.dialogs, undefined);
});
