import assert from "node:assert/strict";

import { expect, test } from "vitest";

import {
  deferred,
  flush,
  holdList,
  setup,
  task,
} from "./controller-test-harness.ts";
import { visibleTasks } from "./selectors.ts";
import type { Task, TaskList } from "./types.ts";

test("panel bootstrap explicitly requests global scope; host scope lists the whole chat without bootstrap", async () => {
  for (const explicit of [false, true]) {
    const { controller, transport } = setup();

    transport.tasks = [
      task("a", "/repo/a", "chat-a"),
      task("b", "/repo/a", "chat-b"),
      task("c", "/repo/b", "chat-a"),
    ];

    if (explicit) {
      controller.applyScope(
        {
          panel_scope: {
            conversation_id: "chat-a",
            repository: "/repo/a",
            revision: "branch",
          },
        },
        false,
      );
    }

    await controller.start();

    const bootstrap = transport.calls
      .filter((call) => call.name === "get_panel_context")
      .map((call) => call.args);

    assert.deepEqual(bootstrap, explicit ? [] : [{ conversation_id: null }]);

    assert.deepEqual(transport.taskListReads[0], {
      conversation_id: explicit ? "chat-a" : null,
      include: [],
      read_completed: "none",
    });

    assert.deepEqual(
      controller.getSnapshot().tasks.map((item) => item.id),
      explicit ? ["a", "c"] : ["a", "b", "c"],
    );
  }
});

test("a host scope supersedes a pending initial conversation", async () => {
  const { controller, transport } = setup();
  const initial = deferred<string>();
  transport.initialConversation = () => initial.promise;

  const starting = controller.start();
  await flush();
  transport.events.scope({ panel_scope: { conversation_id: "new-chat" } });
  initial.resolve("old-chat");
  await starting;

  assert.equal(controller.getSnapshot().conversation, "new-chat");
  assert.ok(!transport.calls.some((call) => call.name === "get_panel_context"));
});

test("switching projects during a read shares only the final project's selection", async () => {
  const { controller, transport } = setup(true);
  transport.projects.push({ repository: "/repo/b", kind: "repository" });
  await controller.start();
  transport.events.host({ ...controller.getSnapshot().host, canShare: true });
  const deliver = await holdList(controller, transport);
  transport.tasks = [task("new", "/repo/b")];
  await controller.showProject("/repo/a");
  await controller.showProject("/repo/b");
  await deliver([task("stale")]);

  assert.equal(transport.taskListReads.at(-1)?.project, "/repo/b");

  expect(controller.getSnapshot()).toMatchObject({
    repository: "/repo/b",
    selected: "new",
    tasks: [{ id: "new" }],
  });

  expect(transport.shared).toMatchObject([
    { selected_task: "new", repository: "/repo/b" },
  ]);
});

test("a manual choice supersedes the project default while its history loads", async () => {
  const { controller, transport } = setup();
  transport.tasks = [task("first"), task("a")];
  await controller.start();
  transport.events.host({ ...controller.getSnapshot().host, canShare: true });

  const history = transport.holdNext("view.chat");
  const opening = controller.showProject("/repo/a");
  await history.started;
  await controller.selection.select("a");
  history.resolve({ items: [], next_cursor: 0 });
  await opening;

  assert.deepEqual(transport.shared, [
    {
      selected_task: "a",
      selected_item: null,
      conversation_id: null,
      repository: "/repo/a",
      revision: "HEAD",
    },
  ]);
});

test("a slow host still receives later selections and a failed share leaves the panel connected", async () => {
  const { controller, transport } = setup(true);
  transport.tasks = [task("a", "/a", "chat"), task("b", "/b", "chat")];
  transport.context = { panel_scope: { conversation_id: "chat" } };
  await controller.start();
  transport.events.host({ ...controller.getSnapshot().host, canShare: true });
  const first = deferred<void>();

  transport.share = async (data) => {
    transport.shared.push(data);
    if (data.selected_task === "b") await first.promise;
  };

  await controller.showProject("/b");
  await controller.showProject("/a");
  first.reject(new Error("Share failed"));
  await flush();

  assert.deepEqual(
    transport.shared.map((item) => item.selected_task),
    ["b", "a"],
  );

  expect(controller.getSnapshot()).toMatchObject({
    selected: "a",
    connection: "Connected",
    error: "Share failed",
  });
});

test("All chats preserves repository and discards a delayed conversation response", async () => {
  const { controller, transport } = setup();

  controller.applyScope(
    {
      panel_scope: {
        conversation_id: "chat-a",
        repository: "/repo/a",
        revision: "feature",
      },
      panel_project_candidate: { repository: "/repo/chat-candidate" },
    },
    false,
  );

  transport.tasks = [task("a", "/repo/a", "chat-a")];
  await controller.start();

  assert.equal(
    controller.getSnapshot().projectCandidate,
    "/repo/chat-candidate",
  );

  controller.setFilter("attention");
  controller.setSearch("old search");
  controller.readCompletedPaging.search();
  const deliver = await holdList(controller, transport);

  transport.tasks = [
    task("a", "/repo/a", "chat-a"),
    task("b", "/repo/a", "chat-b"),
  ];

  await controller.allChats();
  await deliver([task("stale", "/repo/a", "chat-a")]);
  const state = controller.getSnapshot();
  assert.equal(state.conversation, undefined);
  assert.equal(state.repository, "/repo/a");
  assert.equal(state.revision, "feature");
  assert.equal(state.projectCandidate, undefined);
  assert.equal(state.filter, null);
  assert.equal(state.search, "");

  assert.deepEqual(
    state.tasks.map((item) => item.id),
    ["a", "b"],
  );

  expect(transport.taskListReads.at(-1)).toMatchObject({
    conversation_id: null,
    project: "/repo/a",
    read_completed: "none",
  });
});

test("unrelated tool output leaves scope, selection and the open form intact", async () => {
  const { controller, transport } = setup();
  transport.tasks = [task("a", "/repo/a", "chat")];

  controller.applyScope(
    { panel_scope: { conversation_id: "chat", repository: "/repo/a" } },
    false,
  );

  await controller.start();
  await controller.delegate();
  const before = controller.getSnapshot();
  controller.applyScope({}, false);
  const after = controller.getSnapshot();
  assert.equal(after.scopeVersion, before.scopeVersion);
  assert.equal(after.selected, before.selected);
  assert.equal(after.dialog, before.dialog);
});

test("malformed scope data is rejected and the task list waits for a valid scope", async () => {
  const { controller, transport } = setup();

  for (const panel_scope of [
    { conversation_id: 42 },
    { conversation_id: null, repository: 7 },
  ]) {
    assert.equal(controller.applyScope({ panel_scope }, false), false);
  }

  assert.equal(controller.getSnapshot().scopeKnown, false);

  // The bootstrap read returns no usable scope, so the list is never read.
  transport.context = { panel_scope: { conversation_id: 42 } };
  await controller.start();
  assert.equal(controller.getSnapshot().scopeKnown, false);
  assert.equal(transport.taskListReads.length, 0);

  assert.equal(
    controller.applyScope({ panel_scope: { conversation_id: "chat" } }, false),
    true,
  );

  assert.equal(controller.getSnapshot().conversation, "chat");
});

test("opening data selects the default task before the task-list read returns", async () => {
  const { controller, transport } = setup(true);

  const listRead = transport.holdNext<TaskList>("app_list_tasks");

  const done: Task = {
    ...task("done", "/repo/a", "chat"),
    status: "completed",
  };

  const waiting: Task = {
    ...task("waiting", "/repo/a", "chat"),
    pending_input: { id: "q", tool: "ask", kind: "question", input: {} },
  };

  transport.tasks = [done, waiting];
  void controller.start();
  await listRead.started;

  transport.events.scope({
    panel_scope: { conversation_id: "chat" },
    tasks: [done, waiting],
  });

  const snapshot = controller.getSnapshot();
  assert.equal(snapshot.taskListLoading, false);
  assert.equal(snapshot.selected, "waiting");
  assert.equal(snapshot.loadingTaskHistory, "waiting");

  listRead.resolve({ tasks: [done, waiting] });
  await flush();
  assert.equal(controller.getSnapshot().selected, "waiting");
});

test("opening data keeps the task Chat is reading at its latest message read", () => {
  const { controller } = setup(true);

  controller.taskActions.unread.watch("a");

  controller.applyScope(
    {
      panel_scope: { conversation_id: "chat" },
      tasks: [
        { ...task("a", "/repo/a", "chat"), unread: true, read_through: 1 },
        { ...task("b", "/repo/a", "chat"), unread: true, read_through: 3 },
      ],
    },
    false,
  );

  assert.deepEqual(
    controller
      .getSnapshot()
      .tasks.map((item) => [item.id, item.unread, item.read_through]),
    [
      ["a", undefined, undefined],
      ["b", true, 3],
    ],
  );
});

test("opening data defers to the host selection and to narrow unscoped panels", () => {
  const hosted = setup(true);

  hosted.controller.applyScope(
    {
      panel_scope: { conversation_id: "chat" },
      tasks: [task("a", "/repo/a", "chat"), task("b", "/repo/a", "chat")],
      panel_selection: { task_id: "b" },
    },
    false,
  );

  assert.equal(hosted.controller.getSnapshot().selected, "b");

  const narrow = setup();

  narrow.controller.applyScope(
    { panel_scope: { conversation_id: null }, tasks: [task("a")] },
    false,
  );

  assert.equal(narrow.controller.getSnapshot().selected, undefined);
});

test("a list read that began before a selection can't drop it", async () => {
  const { controller, transport } = setup(true);
  transport.tasks = [task("listed")];
  await controller.start();

  const deliver = await holdList(controller, transport);
  // Undo reopens a task the read in flight still lacks.
  await controller.selection.select("reopened");
  transport.tasks = [task("reopened"), task("listed")];
  await deliver();
  await flush();

  assert.equal(controller.getSnapshot().selected, "reopened");

  assert.deepEqual(
    controller.getSnapshot().tasks.map((item) => item.id),
    ["reopened", "listed"],
  );
});

test.each([
  { panel: "narrow", opens: "no task", wide: false, selected: undefined },
  { panel: "wide", opens: "a task", wide: true, selected: "b" },
])(
  "a project switch from the task list opens $opens in a $panel panel",
  async ({ wide, selected }) => {
    const { controller, transport } = setup(wide);
    transport.projects.push({ repository: "/repo/b", kind: "repository" });
    transport.tasks = [task("a", "/repo/a"), task("b", "/repo/b")];
    await controller.start();
    await controller.selection.select("a");
    controller.selection.back();

    await controller.showProject("/repo/b");

    expect(controller.getSnapshot()).toMatchObject({
      repository: "/repo/b",
      selected,
    });
  },
);

test("a chat project filter survives a stale read and a background start, then a task link reveals its task", async () => {
  const { controller, transport } = setup(true);
  const a = task("a", "/a", "chat");
  const b = { ...task("b", "/linked", "chat"), project: "/b" };
  const c = task("c", "/c", "chat");
  transport.tasks = [a, b];

  transport.initialConversation = async () => "chat";

  transport.context = {
    panel_scope: {
      conversation_id: "chat",
      repository: "/a",
      revision: "topic",
    },
  };

  await controller.start();
  const deliver = await holdList(controller, transport);
  await controller.showProject("/b");

  const open = {
    panel_scope: { conversation_id: "chat", repository: "/c" },
    panel_selection: { task_id: "c", tab: "chat" },
  };

  transport.tasks = [c, a, b];
  transport.events.scope({ ...open, result: c, tasks: [c] });
  // The stale list contains the new selection but would remove the picker.
  await deliver([b]);
  const state = controller.getSnapshot();
  expect(state).toMatchObject({ chatProject: "/b", selected: "b" });
  assert.deepEqual(visibleTasks(state), [b]);
  assert.ok(state.tasks.some((item) => item.id === "c"));

  // A start with its own conversation cannot take over the open chat.
  const other = task("other", "/c", "another");

  controller.applyScope(
    {
      panel_scope: { conversation_id: "another", repository: "/c" },
      panel_selection: { task_id: other.id },
      result: other,
      tasks: [other],
    },
    false,
  );

  assert.equal(controller.getSnapshot().conversation, "chat");

  controller.applyScope({ ...open, tasks: transport.tasks }, false);

  expect(controller.getSnapshot()).toMatchObject({
    selected: "c",
    chatProject: null,
    repository: "/a",
    revision: "topic",
  });

  await controller.showProject("/b");
  transport.tasks = [a, c];
  await controller.refresh();
  assert.equal(controller.getSnapshot().chatProject, null);
});

test("a task link changes chats without carrying a folder or worker state across", async () => {
  const { controller, transport } = setup();

  controller.applyScope(
    {
      panel_scope: { conversation_id: "previous" },
      panel_project_candidate: { repository: "/previous", auto_register: true },
    },
    false,
  );

  transport.tasks = [task("b", "/b", "chat"), task("a", "/a", "chat")];

  const context =
    transport.holdNext<typeof transport.context>("get_panel_context");

  controller.applyScope(
    {
      panel_scope: {
        conversation_id: "chat",
        repository: "/b",
        revision: "topic",
      },
      panel_selection: { task_id: "b" },
      tasks: transport.tasks,
    },
    false,
  );

  const starting = controller.start();
  await context.started;
  // The project group's menu can filter the opening list before the folder resolves.
  await controller.showProject("/b");

  assert.equal(controller.getSnapshot().projectCandidate, undefined);
  // Advanced can finish a worker read before the chat folder is known.
  controller.newTasks.openDelegate();
  await flush();

  context.resolve({
    panel_scope: { conversation_id: "chat", repository: "/a" },
  });

  await starting;

  assert.deepEqual(
    transport.calls
      .filter((call) => call.name === "list_workers")
      .map((call) => call.args.repository),
    [undefined, "/a"],
  );

  expect(controller.getSnapshot()).toMatchObject({
    selected: "b",
    repository: "/a",
    revision: "HEAD",
    chatProject: "/b",
  });

  assert.deepEqual(
    transport.calls.find((call) => call.name === "get_panel_context")?.args,
    { conversation_id: "chat" },
  );
});
