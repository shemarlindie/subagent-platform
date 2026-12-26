import assert from "node:assert/strict";

import { expect, test } from "vitest";

import { deferred, flush, setup, task } from "./controller-test-harness.ts";
import { visibleTasks } from "./selectors.ts";
import type { Task } from "./types.ts";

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

    const bootstrap = transport.calls.filter(
      (call) => call.name === "get_panel_context",
    );

    assert.equal(bootstrap.length, explicit ? 0 : 1);

    if (!explicit) {
      const [call] = bootstrap;
      assert.ok(call);
      assert.deepEqual(call.args, { conversation_id: null });
    }

    assert.deepEqual(
      transport.calls.find((call) => call.name === "app_list_tasks")?.args,
      explicit
        ? {
            conversation_id: "chat-a",
            include: [],
            read_completed: "none",
          }
        : {
            conversation_id: null,
            include: [],
            read_completed: "none",
          },
    );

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

test("a project switch rejects an old list response and refreshes the current scope", async () => {
  const { controller, transport } = setup();
  await controller.start();
  const gate = deferred<{ tasks: Task[] }>();

  transport.handler = (name, args) => {
    if (name === "app_list_tasks" && args.project === "/repo/b") {
      return { tasks: [task("new", "/repo/b")] };
    }

    if (name === "app_list_tasks") return gate.promise;

    return undefined;
  };

  const oldRefresh = controller.refresh();
  await flush();
  await controller.changeProject("/repo/b");
  gate.resolve({ tasks: [task("stale")] });
  await oldRefresh;
  await flush();

  assert.deepEqual(
    controller.getSnapshot().tasks.map((item) => item.id),
    ["new"],
  );

  assert.equal(controller.getSnapshot().repository, "/repo/b");
});

test("sharing sends the selected task identity to the host", async () => {
  const { controller, transport } = setup();
  transport.tasks = [task("a")];
  await controller.start();
  transport.events.host({ ...controller.getSnapshot().host, canShare: true });

  await controller.selection.select("a");
  await controller.share();

  assert.deepEqual(transport.shared.slice(-2), [
    {
      selected_task: "a",
      selected_item: null,
      conversation_id: null,
      repository: "/repo/a",
      revision: "HEAD",
    },
    {
      selected_task: "a",
      selected_item: null,
      conversation_id: null,
      repository: "/repo/a",
      revision: "HEAD",
    },
  ]);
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
  const gate = deferred<{ tasks: Task[] }>();

  transport.handler = (name, args) => {
    if (name === "app_list_tasks" && args.conversation_id === "chat-a") {
      return gate.promise;
    }

    if (name === "app_list_tasks") {
      return {
        tasks: [task("a", "/repo/a", "chat-a"), task("b", "/repo/a", "chat-b")],
      };
    }

    return undefined;
  };

  const oldRefresh = controller.refresh();
  await flush();
  await controller.allChats();
  gate.resolve({ tasks: [task("stale", "/repo/a", "chat-a")] });
  await oldRefresh;
  await flush();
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

  expect(
    transport.calls.filter((call) => call.name === "app_list_tasks").at(-1)
      ?.args,
  ).toMatchObject({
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

  assert.equal(
    controller.applyScope({ panel_scope: { conversation_id: 42 } }, false),
    false,
  );

  assert.equal(
    controller.applyScope(
      { panel_scope: { conversation_id: null, repository: 7 } },
      false,
    ),
    false,
  );

  assert.equal(controller.getSnapshot().scopeKnown, false);

  // The bootstrap read returns no usable scope, so the list is never read.
  transport.context = { panel_scope: { conversation_id: 42 } };
  await controller.start();
  assert.equal(controller.getSnapshot().scopeKnown, false);
  assert.ok(!transport.calls.some((call) => call.name === "app_list_tasks"));

  assert.equal(
    controller.applyScope({ panel_scope: { conversation_id: "chat" } }, false),
    true,
  );

  assert.equal(controller.getSnapshot().conversation, "chat");
});

test("opening data selects the default task before the task-list read returns", async () => {
  const { controller, transport } = setup(true);

  const listRead = deferred<{ tasks: Task[] }>();

  transport.handler = (name) =>
    name === "app_list_tasks" ? listRead.promise : undefined;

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
  await flush();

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

  const gate = deferred<{ tasks: Task[] }>();

  transport.handler = (name) =>
    name === "app_list_tasks" ? gate.promise : undefined;

  const refresh = controller.refresh();
  await flush();
  // Undo reopens a task the read in flight still lacks.
  await controller.selection.select("reopened");
  transport.handler = undefined;
  transport.tasks = [task("reopened"), task("listed")];
  gate.resolve({ tasks: [task("listed")] });
  await refresh;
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
    transport.tasks = [task("a", "/repo/a"), task("b", "/repo/b")];
    await controller.start();
    await controller.selection.select("a");
    controller.selection.back();

    await controller.changeProject("/repo/b");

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
  const old = deferred<{ tasks: Task[] }>();

  transport.handler = (name) =>
    name === "app_list_tasks" ? old.promise : undefined;

  const read = controller.refresh();
  await flush();
  await controller.showProject("/b");

  const open = {
    panel_scope: { conversation_id: "chat", repository: "/c" },
    panel_selection: { task_id: "c", tab: "chat" },
  };

  transport.tasks = [c, a, b];
  transport.events.scope({ ...open, result: c, tasks: [c] });
  transport.handler = undefined;
  // The stale list contains the new selection but would remove the picker.
  old.resolve({ tasks: [b] });
  await read;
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

  const context = deferred<typeof transport.context>();

  transport.handler = (name) =>
    name === "get_panel_context" ? context.promise : undefined;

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
  await flush();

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
    chatProject: null,
  });

  assert.deepEqual(
    transport.calls.find((call) => call.name === "get_panel_context")?.args,
    { conversation_id: "chat" },
  );
});
