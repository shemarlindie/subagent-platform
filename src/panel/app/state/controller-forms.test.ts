import assert from "node:assert/strict";

import { test } from "vitest";

import { taskProjects } from "../../features/delegation/delegation.ts";
import {
  defaults,
  deferred,
  flush,
  holdList,
  setup,
  task,
} from "./controller-test-harness.ts";
import type { Defaults, Task } from "./types.ts";

test("settings opens before its read and keeps its section across scope changes", async () => {
  const { controller, transport } = setup();
  await controller.start();

  function assertSettingsStatus(expected: string) {
    const dialog = controller.getSnapshot().dialog;
    assert.ok(dialog?.kind === "settings");
    assert.equal(dialog.status, expected);
  }

  const settingsRead = deferred<{ sections: never[]; values: Defaults }>();

  transport.handler = (name) =>
    name === "get_settings" ? settingsRead.promise : undefined;

  await controller.settings();
  assertSettingsStatus("loading");

  controller.dialogs.saveSettingsSection("models");

  controller.applyScope(
    { panel_scope: { conversation_id: "another-chat" } },
    false,
  );

  assertSettingsStatus("loading");

  settingsRead.resolve({ sections: [], values: defaults });
  await flush();

  assertSettingsStatus("ready");
  assert.equal(controller.dialogs.lastSettingsSection(), "models");
  assert.equal(controller.dialogs.draft("settings"), undefined);
});

test("delegation project lookup discarded when conversation changes", async () => {
  const { controller, transport } = setup();
  await controller.start();
  const gate = deferred<{ values: Defaults }>();

  transport.handler = (name) =>
    name === "get_settings" ? gate.promise : undefined;

  const opening = controller.delegate();
  await flush();
  const loading = controller.getSnapshot().dialog;
  assert.ok(loading?.kind === "delegate");
  assert.equal(loading.statuses.settings, "loading");
  controller.dialogs.saveField("delegate", "description", "Keep this draft");

  assert.equal(
    controller.dialogs.draft("delegate")?.description,
    "Keep this draft",
  );

  let submitted = false;

  await controller.submit(async () => {
    submitted = true;
  });

  assert.equal(submitted, false);
  assert.equal(controller.getSnapshot().busy, false);

  controller.applyScope(
    { panel_scope: { conversation_id: "another-chat" } },
    false,
  );

  gate.resolve({ values: defaults });
  await opening;
  await flush();
  assert.equal(controller.getSnapshot().dialog, undefined);
});

test("delegation shares the started task only after review", async () => {
  const { controller, transport } = setup(true);
  transport.tasks = [task("previous")];
  await controller.start();
  await controller.delegate();
  await flush();
  transport.events.host({ ...controller.getSnapshot().host, canShare: true });

  assert.equal(await controller.submit(async () => false), true);
  assert.equal(controller.getSnapshot().dialog?.kind, "delegate");
  assert.equal(transport.shared.length, 0);

  const started = task("started");
  transport.tasks = [...transport.tasks, started];
  await controller.submit(async () => started);
  assert.equal(controller.getSnapshot().selected, started.id);

  assert.deepEqual(
    transport.shared.map((item) => item.selected_task),
    [started.id],
  );
});

test("in-flight mutation never selects its returned task after the host changes scope", async () => {
  const { controller } = setup();
  await controller.start();
  await controller.delegate();
  await flush();
  const original = controller.getSnapshot().dialog;
  const gate = deferred<Task>();
  let navigated = false;

  const submitting = controller.submit(
    () => gate.promise,
    () => {
      navigated = true;
    },
  );

  controller.applyScope(
    { panel_scope: { conversation_id: "new-chat", repository: "/repo/b" } },
    false,
  );

  assert.equal(controller.getSnapshot().busy, true);
  gate.resolve(task("old-outcome"));
  await submitting;
  assert.equal(controller.getSnapshot().selected, undefined);
  assert.equal(controller.getSnapshot().dialog, original);
  assert.equal(controller.getSnapshot().busy, false);
  assert.match(controller.getSnapshot().formError, /original scope/);
  assert.equal(navigated, false);
  let retryCalls = 0;

  await controller.submit(async () => {
    retryCalls++;
  });

  assert.equal(retryCalls, 0);
  assert.match(controller.getSnapshot().formError, /reopen/);
});

test("approved parent roots allow delegation in a scoped subrepository", async () => {
  const { controller, transport } = setup();
  transport.projects = [{ repository: "/repo", kind: "parent" }];

  controller.applyScope(
    {
      panel_scope: {
        conversation_id: null,
        repository: "/repo/sub",
        revision: "feature",
      },
    },
    false,
  );

  await controller.start();
  await controller.delegate();
  await flush();
  assert.equal(controller.getSnapshot().dialog?.kind, "delegate");
  const dialog = controller.getSnapshot().dialog;

  if (dialog?.kind === "delegate") {
    assert.equal(dialog.repository, "/repo/sub");
    assert.equal(dialog.revision, "feature");
  }
});

test("automatic global history does not prefill delegation, while an intentional selection does", async () => {
  const { controller, transport } = setup(true);
  transport.tasks = [task("history", "/history")];

  transport.projects = [
    { repository: "/repo/a", kind: "repository" },
    { repository: "/repo/b", kind: "repository" },
    { repository: "/history", kind: "repository" },
  ];

  await controller.start();
  await controller.delegate();
  await flush();
  let dialog = controller.getSnapshot().dialog;

  assert.equal(
    dialog?.kind === "delegate" ? dialog.repository : "wrong dialog",
    undefined,
  );

  controller.dismiss();
  await controller.selection.select("history");
  await controller.delegate();
  await flush();
  dialog = controller.getSnapshot().dialog;

  assert.equal(
    dialog?.kind === "delegate" ? dialog.repository : undefined,
    "/history",
  );
});

test("an unapproved chat folder requires a choice and becomes the default when added", async () => {
  for (const auto of [false, true]) {
    const { controller, transport } = setup();

    controller.applyScope(
      {
        panel_scope: { conversation_id: "chat-a" },
        panel_project_candidate: {
          repository: "/repo/chat",
          auto_register: auto,
        },
      },
      false,
    );

    await controller.start();
    await controller.delegate();
    await flush();
    const dialog = controller.getSnapshot().dialog;
    assert.equal(dialog?.kind, "delegate");

    if (dialog?.kind === "delegate") {
      assert.equal(dialog.repository, undefined);

      assert.equal(
        taskProjects(controller.getSnapshot()).find((row) => row.pending)
          ?.repository,
        auto ? "/repo/chat" : undefined,
      );
    }

    // A registered project never triggers registration.
    await controller.projects.addChatProjectForTask("/repo/a");

    transport.handler = (name) => {
      if (name === "list_projects") {
        return [
          ...transport.projects,
          { repository: "/repo/chat", kind: "repository" },
        ];
      }

      if (name === "app_register_project") {
        return { repository: "/repo/chat", kind: "repository" };
      }

      return undefined;
    };

    await controller.projects.addChatProjectForTask("/repo/chat");

    const registrations = transport.calls.filter(
      (call) => call.name === "app_register_project",
    );

    assert.deepEqual(
      registrations.map((call) => call.args),
      auto ? [{ repository: "/repo/chat" }] : [],
    );

    const state = controller.getSnapshot();
    assert.equal(state.projectCandidate, auto ? undefined : "/repo/chat");
    assert.equal(state.repository, auto ? "/repo/chat" : undefined);
  }
});

test("a removed task invalidates a busy dialog once and cannot select its late result", async () => {
  const { controller, transport } = setup(true);
  const original = task("removed");
  transport.tasks = [original];
  await controller.start();
  transport.events.host({ ...controller.getSnapshot().host, canShare: true });
  controller.open({ kind: "delete", task: original });
  const gate = deferred<Task>();
  const submitting = controller.submit(() => gate.promise);
  const version = controller.getSnapshot().scopeVersion;
  controller.setSearch("missing");
  transport.tasks = [task("remaining", "/repo/b")];
  const removed = await holdList(controller, transport);
  const rerun = transport.holdNext("app_list_tasks");
  const refresh = removed();
  await rerun.started;
  // Clearing the search invalidates the first read for the replacement.
  controller.setSearch("");
  rerun.resolve({ tasks: transport.tasks });
  await refresh;
  await controller.refresh();
  assert.equal(controller.getSnapshot().scopeVersion, version + 1);
  assert.equal(controller.getSnapshot().selected, "remaining");

  assert.deepEqual(
    transport.shared.map((item) => item.selected_task),
    ["remaining"],
  );

  gate.resolve(original);
  await submitting;
  assert.equal(controller.getSnapshot().selected, "remaining");
  assert.match(controller.getSnapshot().formError, /original scope/);
});

test("revoking the edited delegation repository rejects selection of an in-flight result", async () => {
  const { controller, transport } = setup();
  transport.projects.push({ repository: "/repo/b", kind: "repository" });
  await controller.start();
  await controller.delegate();
  await flush();
  controller.dialogs.saveField("delegate", "repository", "/repo/b");
  const gate = deferred<Task>();
  const submitting = controller.submit(() => gate.promise);

  transport.projects = transport.projects.filter(
    (project) => project.repository !== "/repo/b",
  );

  await controller.refresh();
  gate.resolve(task("late", "/repo/b"));
  await submitting;
  assert.equal(controller.getSnapshot().selected, undefined);
  assert.match(controller.getSnapshot().formError, /original scope/);
});
