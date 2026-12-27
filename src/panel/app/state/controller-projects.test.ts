import assert from "node:assert/strict";

import { test } from "vitest";

import { deferred, flush, setup, task } from "./controller-test-harness.ts";

test("a replay checks the latest grants even when a registry read is in flight", async () => {
  const { controller, transport } = setup();

  transport.context = {
    panel_scope: { conversation_id: null },
    review_project: "/repo/a",
  };

  await controller.start();
  assert.equal(controller.getSnapshot().projectAccess, undefined);

  const stale = transport.holdNext<typeof transport.projects>("list_projects");
  const refresh = controller.refresh();
  await stale.started;
  const previous = transport.projects;
  transport.projects = [{ repository: "/repo", kind: "parent" }];
  controller.applyScope(transport.context);
  assert.equal(controller.getSnapshot().projectAccess, undefined);
  stale.resolve(previous);
  await refresh;

  assert.equal(controller.getSnapshot().projectAccess?.repository, "/repo/a");
});

test("project management discards a stale registry read and reconciles selected removal", async () => {
  const { controller, transport } = setup();
  transport.tasks = [task("a")];
  await controller.start();
  await controller.changeProject("/repo/a");
  controller.manageProjects();
  const gate = transport.holdNext<typeof transport.projects>("list_projects");
  const refresh = controller.refresh();
  await gate.started;

  transport.handler = (name) => {
    if (name !== "app_remove_project") return;
    transport.projects = [];

    return { repository: "/repo/a" };
  };

  await controller.projects.manage("/repo/a");
  gate.resolve([{ repository: "/repo/a", kind: "repository" }]);
  await refresh;
  await flush();
  assert.deepEqual(controller.getSnapshot().projects, []);
  assert.equal(controller.getSnapshot().repository, undefined);
  assert.equal(controller.getSnapshot().dialog, undefined);
  assert.equal(transport.tasks.length, 1);
});

test("a task-list read predating project removal never publishes its deleted tasks", async (t) => {
  const { controller, transport } = setup();

  transport.projects = [
    { repository: "/repo/a", kind: "repository" },
    { repository: "/repo/b", kind: "repository" },
  ];

  const survivor = task("survivor", "/repo/b");
  transport.tasks = [task("existing", "/repo/a"), survivor];
  await controller.start();
  await controller.selection.select(survivor.id);
  controller.manageProjects();
  const tasksRead = transport.holdNext("app_list_tasks");

  const staleTasks: string[] = [];

  const unsubscribe = controller.subscribe(() => {
    if (controller.getSnapshot().tasks.some((item) => item.id === "deleted")) {
      staleTasks.push("deleted");
    }
  });

  t.onTestFinished(() => {
    unsubscribe();
  });

  const before = transport.taskListReadCount;
  const refresh = controller.refresh();
  await tasksRead.started;
  assert.equal(transport.taskListReadCount, before + 1);

  transport.handler = (name) => {
    if (name !== "app_remove_project") return;
    transport.projects = [{ repository: "/repo/b", kind: "repository" }];
    transport.tasks = [survivor];

    return { repository: "/repo/a" };
  };

  assert.equal(
    await controller.projects.manage("/repo/a", undefined, {
      deleteTasks: true,
    }),
    true,
  );

  tasksRead.resolve({ tasks: [task("deleted", "/repo/a"), survivor] });
  await refresh;
  await flush();

  assert.deepEqual(staleTasks, []);

  assert.deepEqual(
    controller.getSnapshot().tasks.map((item) => item.id),
    [survivor.id],
  );
});

test("other-panel removal clears selected project while renaming preserves scope", async () => {
  const { controller, transport } = setup();
  await controller.start();
  await controller.changeProject("/repo/a");
  controller.manageProjects();
  const version = controller.getSnapshot().scopeVersion;

  transport.handler = (name) => {
    if (name === "app_rename_project") return { name: "Renamed" };

    if (name === "list_projects") {
      return [{ repository: "/repo/a", name: "Renamed", kind: "repository" }];
    }

    return undefined;
  };

  await controller.projects.manage("/repo/a", "Renamed");
  assert.equal(controller.getSnapshot().scopeVersion, version);
  const [renamed] = controller.getSnapshot().projects;
  assert.ok(renamed);
  assert.equal(renamed.name, "Renamed");
  assert.equal(controller.getSnapshot().repository, "/repo/a");

  transport.handler = (name) => (name === "list_projects" ? [] : undefined);

  await controller.refresh();
  assert.equal(controller.getSnapshot().repository, undefined);
  assert.equal(controller.getSnapshot().dialog, undefined);
});

test("a project mutation finishing in another scope cannot leave the panel busy or select old work", async () => {
  const { controller, transport } = setup();
  await controller.start();
  controller.manageProjects();
  const gate = deferred<{ repository: string }>();

  transport.handler = (name) =>
    name === "app_remove_project" ? gate.promise : undefined;

  const removing = controller.projects.manage("/repo/a");
  await flush();

  controller.applyScope(
    {
      panel_scope: { conversation_id: "new-chat", repository: "/new-project" },
    },
    false,
  );

  gate.resolve({ repository: "/repo/a" });
  await removing;
  await flush();
  assert.equal(controller.getSnapshot().busy, false);
  assert.equal(controller.getSnapshot().dialog, undefined);
  assert.equal(controller.getSnapshot().conversation, "new-chat");
  assert.equal(controller.getSnapshot().repository, "/new-project");
});

test("switching into a chat exits project management and late writes cannot return to it", async () => {
  const { controller } = setup();
  await controller.start();
  controller.manageProjects();
  assert.equal(controller.getSnapshot().page, "projects");
  controller.applyScope({ panel_scope: { conversation_id: "chat" } }, false);
  assert.equal(controller.getSnapshot().page, "tasks");
  controller.manageProjects();
  assert.equal(controller.getSnapshot().page, "tasks");
  assert.equal(controller.getSnapshot().dialog, undefined);
  assert.equal(await controller.projects.manage("/repo/a", "Renamed"), false);
});

test("another panel removing a project closes its confirmation and retains the Projects page", async () => {
  const { controller, transport } = setup();
  await controller.start();
  controller.manageProjects();
  const [project] = controller.getSnapshot().projects;
  assert.ok(project);
  controller.projects.remove(project);
  assert.equal(controller.getSnapshot().dialog?.kind, "remove-project");
  transport.projects = [];
  await controller.refresh();
  assert.equal(controller.getSnapshot().dialog, undefined);
  assert.equal(controller.getSnapshot().page, "projects");
});
