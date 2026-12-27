import assert from "node:assert/strict";

import { expect, onTestFinished, test, vi } from "vitest";

import { panelSettingsDefaults } from "../../../core/shared/settings/settings-schema.ts";
import type { ArchiveResult } from "../../../core/shared/tasks/archive.ts";
import type { ReadState } from "../../../core/shared/tasks/conversation/unread.ts";
import type { PinResult } from "../../../core/shared/tasks/pins.ts";
import {
  claudeWorker,
  deferred,
  flush,
  setup,
  task,
  type FakeTransport,
} from "./controller-test-harness.ts";
import type { Controller } from "./controller.ts";
import type { Task, TaskList } from "./types.ts";

/** Fake all timers or just timeouts when the clock should keep running. */
function setupPolling(timers: "timeouts" | "all") {
  if (timers === "all") vi.useFakeTimers();
  else vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());

  return setup();
}

test.for(["boot:1", "boot:2"])(
  "startup reads the pane again only if previews reached a different revision (%s)",
  async (revision) => {
    const { controller, transport } = setupPolling("all");

    transport.handler = (name, args) =>
      name === "app_wait_for_updates" && !args.view ? { revision } : undefined;

    const starting = controller.start();

    controller.followPreviews({
      target: { conversation_id: "chat" },
      busy: false,
      receive: vi.fn(),
    });

    await starting;
    await vi.advanceTimersByTimeAsync(0);
    const views = transport.updateReads.filter((args) => args.view);
    assert.equal(views.length, revision === transport.revision ? 1 : 2);
  },
);

test.for(["loads", "fails"] as const)(
  "startup waits for a scope-triggered refresh that %s before following updates",
  async (outcome, t) => {
    const context = deferred<unknown>();
    const details = deferred<unknown>();

    t.onTestFinished(() => {
      context.resolve({ panel_scope: { conversation_id: null } });
      details.resolve({ events: [] });
    });

    const { controller, transport } = setup();
    transport.tasks = [task("a")];

    transport.handler = (name) => {
      if (name === "get_panel_context") return context.promise;
      if (name === "view.activity") return details.promise;

      return undefined;
    };

    const starting = controller.start();
    await flush();

    transport.events.scope({
      panel_scope: { conversation_id: null },
      panel_selection: { task_id: "a", tab: "activity" },
    });

    context.resolve({ panel_scope: { conversation_id: null } });
    await flush();

    assert.equal(transport.polls.length, 0);

    if (outcome === "loads") {
      details.resolve({
        events: [{ id: 1, task_id: "a", type: "log", timestamp: "", data: {} }],
      });
    } else {
      details.reject(new Error("Activity unavailable"));
    }

    await starting;

    assert.equal(transport.polls.length, 1);

    if (outcome === "loads") {
      expect(transport.polls[0]).toMatchObject({
        after: "boot:1",
        view: { activity: { task_id: "a", after: 1 } },
      });
    } else {
      assert.match(controller.getSnapshot().error, /Activity unavailable/);
      assert.equal(controller.getSnapshot().connection, "Reconnecting…");
    }
  },
);

test("a startup view dropped for a scope change doesn't set the first wait's revision", async () => {
  const { controller, transport } = setup();
  const first = deferred<{ tasks: Task[] }>();
  let lists = 0;

  transport.handler = (name) => {
    if (name !== "app_list_tasks") return undefined;
    lists += 1;
    if (lists === 1) return first.promise;
    if (lists === 2) return Promise.reject(new Error("List unavailable"));

    return undefined;
  };

  const starting = controller.start();
  await flush();
  transport.events.scope({ panel_scope: { conversation_id: "chat-b" } });
  first.resolve({ tasks: [task("a")] });
  await starting;

  const [wait] = transport.polls;

  // Without a revision the service answers at once, so the new scope loads.
  assert.ok(wait);
  assert.equal(wait.after, undefined);
});

/** Holds the next long poll until the test supplies its revision and task. */
function holdPoll(transport: FakeTransport) {
  const poll = deferred<unknown>();

  transport.handler = (name, args) =>
    name === "app_wait_for_updates" && args.wait_ms ? poll.promise : undefined;

  return (revision: string, id: string) => {
    transport.handler = undefined;

    poll.resolve({
      revision,
      view: {
        built_at: Date.now(),
        json_bytes: 0,
        settings: panelSettingsDefaults,
        projects: transport.projects,
        list: { tasks: [task(id)] },
      },
    });
  };
}

test.for(["hidden", "submitting"] as const)(
  "the panel reads one fresh view on return after a poll finishes while %s",
  async (phase) => {
    const { controller, transport, environment } = setupPolling("all");

    const finish = holdPoll(transport);

    await controller.start();

    if (phase === "submitting") {
      // A failed submission leaves the poll's refresh pending until we return.
      controller.projects.add();

      await controller.submit(async () => {
        finish("boot:2", "old");
        await flush();
        environment.setHidden(true);

        throw new Error("Submission failed");
      });
    } else {
      // Stay on the list so the new session needs no task detail reads.
      controller.selection.showList();
      environment.setHidden(true);
      finish("boot:2", "old");
    }

    transport.calls.length = 0;
    await vi.advanceTimersByTimeAsync(30000);
    assert.equal(transport.updateReads.length, 0);
    assert.equal(controller.getSnapshot().tasks.length, 0);

    if (phase === "hidden") {
      transport.events.scope({ panel_scope: { conversation_id: "next" } });
      await flush();
      assert.equal(controller.getSnapshot().conversation, "next");
      assert.equal(transport.updateReads.length, 0);
    }

    transport.tasks = [task("new", "/repo/a", "next")];
    transport.revision = "boot:3";
    environment.setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    assert.equal(controller.getSnapshot().tasks[0]?.id, "new");
    assert.equal(transport.updateReads.length, 1);
    await vi.advanceTimersByTimeAsync(100);
    assert.equal(transport.polls.at(-1)?.after, transport.revision);
  },
);

for (const phase of ["connect", "read", "poll"] as const) {
  test(`host teardown during ${phase} stops further reads and refreshes`, async () => {
    const { controller, transport } = setupPolling("timeouts");
    const gate = deferred<void>();
    if (phase === "connect") transport.connectGate = gate.promise;
    // The console's fallback refresh polls.
    if (phase === "poll") transport.streamUpdates();

    if (phase === "read") {
      transport.handler = (name) =>
        name === "app_list_tasks"
          ? gate.promise.then(() => ({ tasks: [] }))
          : undefined;
    }

    const starting = controller.start();
    await flush();

    if (phase === "poll") {
      await starting;

      transport.handler = (name) =>
        name === "app_list_tasks"
          ? gate.promise.then(() => ({ tasks: [] }))
          : undefined;

      vi.advanceTimersByTime(30000);
      await flush();
    }

    transport.events.teardown();
    const calls = transport.calls.length;
    gate.resolve();
    await starting;
    await flush();
    vi.advanceTimersByTime(30000);
    await flush();
    assert.equal(transport.calls.length, calls);
    assert.equal(transport.watches, phase === "poll" ? 1 : 0);
    assert.equal(transport.disposals, 1);
    await assert.rejects(controller.tool("app_list_tasks"), /closed/);
  });
}

test("a successful queued refresh clears the earlier read's failure", async (t) => {
  const first = deferred<unknown>();

  t.onTestFinished(() => {
    first.resolve({ tasks: [] });
  });

  const { controller, transport } = setup();
  transport.tasks = [task("a")];

  transport.handler = (name) =>
    name === "app_list_tasks" ? first.promise : undefined;

  const starting = controller.start();
  await flush();
  await controller.refresh();
  transport.handler = undefined;
  first.reject(new Error("Temporary read failure"));
  await starting;

  assert.equal(controller.getSnapshot().connection, "Connected");
  assert.equal(controller.getSnapshot().error, "");

  assert.deepEqual(
    controller.getSnapshot().tasks.map((item) => item.id),
    ["a"],
  );
});

test("the fallback refresh skips hidden panels and waits for a pending refresh", async () => {
  const { controller, transport, environment } = setupPolling("timeouts");
  transport.streamUpdates();
  await controller.start();
  environment.setHidden(true);

  const initial = transport.updateReads.length;
  vi.advanceTimersByTime(30000);
  await flush();
  assert.equal(transport.updateReads.length, initial);
  environment.setHidden(false);
  const gate = transport.holdNext<TaskList>("app_list_tasks");

  vi.advanceTimersByTime(30000);
  await gate.started;
  const pending = transport.updateReads.length;
  assert.equal(pending, initial + 1);
  vi.advanceTimersByTime(60000);
  await flush();
  assert.equal(transport.updateReads.length, pending);
  gate.resolve({ tasks: [] });
  await flush();
  vi.advanceTimersByTime(30000);
  await flush();
  assert.equal(transport.updateReads.length, pending + 1);
});

test("the fallback refresh reports tool failures then retries successfully", async () => {
  const { controller, transport } = setupPolling("timeouts");
  transport.streamUpdates();
  await controller.start();
  let fails = true;

  transport.handler = (name) =>
    name === "app_list_tasks" && fails
      ? Promise.reject(new Error("Host temporarily unavailable"))
      : undefined;

  vi.advanceTimersByTime(30000);
  await flush();
  assert.equal(controller.getSnapshot().connection, "Reconnecting…");
  assert.match(controller.getSnapshot().error, /temporarily unavailable/);
  fails = false;
  vi.advanceTimersByTime(30000);
  await flush();

  assert.equal(controller.getSnapshot().connection, "Connected");

  assert.equal(controller.getSnapshot().error, "");
});

test("embedded startup retries through its update wait when its first read fails", async () => {
  const { controller, transport } = setupPolling("timeouts");
  let fails = true;

  transport.handler = (name) =>
    name === "app_list_tasks" && fails
      ? Promise.reject(new Error("Host temporarily unavailable"))
      : undefined;

  await controller.start();
  assert.equal(controller.getSnapshot().connection, "Reconnecting…");
  assert.match(controller.getSnapshot().error, /temporarily unavailable/);
  assert.equal(transport.watches, 0);

  // The update wait's first try fails too.
  await flush();
  fails = false;

  const previousReads = transport.taskListReadCount;

  // The update wait's first retry returns the view.
  vi.advanceTimersByTime(2000);
  await flush();

  assert.equal(transport.taskListReadCount, previousReads + 1);

  assert.equal(controller.getSnapshot().connection, "Connected");

  assert.equal(controller.getSnapshot().error, "");
});

test("the panel retries missing scope when it reopens", async () => {
  const { controller, transport, environment } = setupPolling("all");

  transport.initialConversation = () => Promise.resolve("chat");
  let attempts = 0;

  transport.handler = (name, args) => {
    if (name !== "get_panel_context") return undefined;
    attempts++;
    if (attempts <= 2) throw new Error("Context unavailable");

    return { panel_scope: { conversation_id: args.conversation_id } };
  };

  // Both startup and the first revision failed to resolve the chat.
  await controller.start();
  await flush();
  assert.equal(attempts, 2);
  environment.setHidden(true);
  // The minimum gap passes while hidden.
  await vi.advanceTimersByTimeAsync(100);
  assert.equal(attempts, 2);

  environment.setHidden(false);
  await flush();
  assert.equal(controller.getSnapshot().conversation, "chat");
  assert.equal(controller.getSnapshot().error, "");
});

test("the task list doesn't wait for workers, whose model discovery can take a while", async () => {
  const { controller, transport } = setup();

  transport.handler = (name) =>
    name === "list_workers" ? new Promise(() => {}) : undefined;

  await controller.start();
  assert.equal(controller.getSnapshot().taskListLoading, false);
  assert.equal(controller.getSnapshot().workersLoaded, false);
});

test("background refresh checks readiness without catalogs and reuses ready workers for five minutes", async () => {
  const { controller, transport } = setup();

  let ready = false;

  transport.handler = (name) =>
    name === "list_workers" ? [claudeWorker(ready)] : undefined;

  const workerReads = () =>
    transport.calls.filter((call) => call.name === "list_workers").length;

  await controller.start();
  await controller.refresh();
  assert.equal(workerReads(), 2);

  assert.deepEqual(
    transport.calls.find((call) => call.name === "list_workers")?.args,
    { catalog: "omit" },
  );

  ready = true;
  await controller.refresh();
  await flush();
  assert.equal(controller.getSnapshot().workers[0]?.readiness?.ready, true);

  // Within five minutes, a ready list is reused.
  const start = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(start + 4 * 60_000);
  await controller.refresh();
  assert.equal(workerReads(), 3);

  clock.mockReturnValue(start + 5 * 60_000 + 1000);
  ready = false;
  await controller.refresh();
  await flush();
  assert.equal(workerReads(), 4);
  assert.equal(controller.getSnapshot().workers[0]?.readiness?.ready, false);
});

test("a new revision refreshes a visible panel, and a hidden one once it is shown", async () => {
  const { controller, transport, environment } = setupPolling("timeouts");
  await controller.start();

  const initial = transport.taskListReadCount;
  transport.events.revision("boot:1");
  vi.advanceTimersByTime(100);
  await flush();
  assert.equal(transport.taskListReadCount, initial + 1);

  environment.setHidden(true);
  transport.events.revision("boot:2");
  vi.advanceTimersByTime(100);
  await flush();
  assert.equal(transport.taskListReadCount, initial + 1);
  environment.setHidden(false);
  await flush();
  assert.equal(transport.taskListReadCount, initial + 2);
});

test("each completed refresh restarts the fallback wait", async () => {
  const { controller, transport } = setupPolling("timeouts");
  transport.streamUpdates();
  await controller.start();

  const initial = transport.taskListReadCount;
  vi.advanceTimersByTime(20000);
  await controller.refresh();
  vi.advanceTimersByTime(20000);
  await flush();
  assert.equal(transport.taskListReadCount, initial + 1);
  vi.advanceTimersByTime(10000);
  await flush();
  assert.equal(transport.taskListReadCount, initial + 2);
});

test("a refresh leaves the connection status the transport reports", async () => {
  const { controller, transport } = setup();
  await controller.start();
  assert.equal(controller.getSnapshot().connection, "Connected");

  transport.events.status("Connected");
  await controller.refresh();
  assert.equal(controller.getSnapshot().connection, "Connected");

  transport.handler = (name) =>
    name === "app_list_tasks"
      ? Promise.reject(new Error("Host temporarily unavailable"))
      : undefined;

  await assert.rejects(controller.refresh(), /temporarily unavailable/);
  assert.equal(controller.getSnapshot().connection, "Connected");
});

/** Start a refresh now and deliver its captured rows after the write settles. */
async function holdList(controller: Controller, transport: FakeTransport) {
  const tasks = transport.tasks;
  const list = transport.holdNext<TaskList>("app_list_tasks");
  const refresh = controller.refresh();
  await list.started;

  return () => {
    list.resolve({ tasks });

    return refresh;
  };
}

/** Every change visible to subscribers, including a reversal within a refresh. */
function transitions(controller: Controller, read: (tasks: Task[]) => boolean) {
  const current = () => read(controller.getSnapshot().tasks);
  const values = [current()];

  controller.subscribe(() => {
    const next = current();
    if (values.at(-1) !== next) values.push(next);
  });

  return values;
}

async function setupChatArchive() {
  const { controller, transport } = setup();
  const done = { ...task("done", "/a", "chat"), status: "completed" as const };
  const other = task("other", "/b", "chat");
  transport.context = { panel_scope: { conversation_id: "chat" } };
  transport.tasks = [done, other];
  await controller.start();
  await controller.showProject("/a");

  return { controller, transport, done, other };
}

test("a refused archive keeps the project filter and error through refreshes", async () => {
  const { controller, transport, done, other } = await setupChatArchive();
  const write = transport.holdNext<ArchiveResult>("app_set_tasks_archived");
  controller.run(() => controller.taskActions.archive.archive([done]));
  await write.started;
  await controller.refresh();
  const pending = controller.getSnapshot();
  write.reject(new Error("Archive unavailable."));
  await flush();
  await controller.refresh();

  const state = controller.getSnapshot();
  expect(pending.chatProject).toBe("/a");
  expect(state.tasks).toEqual([done, other]);
  expect(state.chatProject).toBe("/a");
  expect(state.actionFailure).toBe("Archive unavailable.");
});

test("archive and Undo change visibility once each and respect a project switch during Undo", async () => {
  const { controller, transport, done, other } = await setupChatArchive();

  const visible = transitions(controller, (tasks) =>
    tasks.some((row) => row.id === done.id && !row.archived_at),
  );

  for (const archive of [true, false]) {
    const write = transport.holdNext<ArchiveResult>("app_set_tasks_archived");

    const change = archive
      ? controller.taskActions.archive.archive([done])
      : controller.undo.undo();

    await write.started;
    expect(visible.at(-1)).toBe(!archive);
    if (archive) await controller.refresh();
    else await controller.showProject("/b");

    const deliver = await holdList(controller, transport);
    transport.tasks = archive ? [other] : [done, other];
    write.resolve({ task_ids: [done.id], skipped: [] });
    await change;
    await deliver();
  }

  expect(visible).toEqual([true, false, true]);

  expect(controller.getSnapshot()).toMatchObject({
    chatProject: "/b",
    selected: undefined,
  });
});

test("manual unread stays visible as the worker advances and a pre-save list arrives late", async () => {
  const { controller, transport } = setup();
  const running = task("running");
  transport.tasks = [running];
  await controller.start();
  const unread = transitions(controller, (tasks) => Boolean(tasks[0]?.unread));
  const write = transport.holdNext<ReadState>("app_set_task_read");
  const change = controller.taskActions.unread.markUnread(running);
  await write.started;
  expect(unread.at(-1)).toBe(true);

  const updated = { ...running, turn: 2 };
  transport.tasks = [updated];
  await controller.refresh();
  expect(controller.getSnapshot().tasks[0]?.turn).toBe(2);

  const deliver = await holdList(controller, transport);
  transport.tasks = [{ ...updated, unread: true, read_through: 7 }];
  write.resolve({ unread: true, through: 7 });
  await change;
  await deliver();

  expect(controller.getSnapshot().tasks[0]?.read_through).toBe(7);
  expect(unread).toEqual([false, true]);
});

test("a held wait's view older than the one applied is ignored", async () => {
  const { controller, transport } = setup();
  transport.tasks = [task("current")];
  transport.revision = "boot:5";
  const finish = holdPoll(transport);

  await controller.start();

  // Built before the read the panel already applied.
  finish("boot:4", "older");
  await flush();

  assert.deepEqual(
    controller.getSnapshot().tasks.map((item) => item.id),
    ["current"],
  );
});

test("a poll that skipped completed tasks cannot remove a later search match", async () => {
  const { controller, transport } = setup();
  transport.tasks = [task("running")];
  const finish = holdPoll(transport);
  await controller.start();

  controller.setSearch("needle");
  controller.readCompletedPaging.search();

  transport.tasks = [
    ...transport.tasks,
    { ...task("needle"), status: "completed" },
  ];

  await controller.refresh();

  const match = transitions(controller, (tasks) =>
    tasks.some((item) => item.id === "needle"),
  );

  finish("boot:2", "running");
  await flush();
  expect(match).toEqual([true]);
});

test.for(["title", "queued message"])(
  "a late list cannot undo a confirmed %s or change the next Undo",
  async (field) => {
    const { controller, transport } = setup();
    transport.streamUpdates();

    const message = {
      id: "m",
      message: "Original",
      from: "user",
      delivery: "queue",
    } as const;

    const original = { ...task("a"), title: "Original", queue: [message] };
    transport.tasks = [original];
    await controller.start();

    const rename = field === "title";

    const current = () => {
      const [row] = controller.getSnapshot().tasks;

      return rename ? row?.title : row?.queue[0]?.message;
    };

    const values = [current()];

    controller.subscribe(() => {
      if (current() !== values.at(-1)) values.push(current());
    });

    const list = transport.holdNext<TaskList>("app_list_tasks");
    const refresh = controller.refresh();
    await list.started;
    const tool = rename ? "app_rename_task" : "app_edit_queued_message";

    transport.handler = (name, args) => {
      if (name !== tool) return;

      const value = String(rename ? args.title : args.message);

      const saved = rename
        ? { ...original, title: value }
        : { ...original, queue: [{ ...message, message: value }] };

      transport.tasks = [saved];

      return saved;
    };

    const save = (value: string) =>
      rename
        ? controller.taskActions.rename(original, value)
        : controller.taskActions.editQueued(original, message.id, value);

    await save("First");
    await save("Second");
    const confirmed = current();
    list.resolve({ tasks: [original] });
    await refresh;

    expect(confirmed).toBe("Second");
    expect(values).toEqual(["Original", "First", "Second"]);
    await controller.undo.undo(2);
    await controller.undo.redo(2);

    const edits = ["First", "Second", "First", "Original", "First", "Second"];
    const writes = transport.calls.filter(({ name }) => name === tool);

    expect(writes.map(({ args }) => args)).toEqual(
      edits.map((text) =>
        rename
          ? { task_id: original.id, title: text }
          : { task_id: original.id, message_id: message.id, message: text },
      ),
    );
  },
);

test("a failed refresh reports the read error and leaves a saved rename reversible", async () => {
  const { controller, transport } = setup();
  transport.streamUpdates();
  const original = task("a");
  transport.tasks = [original];
  await controller.start();
  const titles: unknown[] = [];

  transport.handler = (name, args) => {
    if (name === "app_list_tasks" && titles.length === 1) {
      throw new Error("List unavailable");
    }

    if (name !== "app_rename_task") return;
    titles.push(args.title);

    return { ...original, title: args.title };
  };

  await controller.taskActions.rename(original, "Saved");
  await flush();
  expect(controller.getSnapshot().error).toBe("List unavailable");
  expect(controller.getSnapshot().tasks[0]?.title).toBe("Saved");
  await controller.undo.undo();
  expect(titles).toEqual(["Saved", original.title]);
});

async function holdPinChange(target: Task, pin: boolean) {
  const { controller, transport } = setup();
  transport.tasks = [target];
  await controller.start();

  const write = transport.holdNext<PinResult>("app_set_task_pins");
  const change = controller.taskActions.pins.setPinned([target], pin);
  await write.started;

  return { controller, transport, write, change };
}

test("a refresh cannot reverse an unpin while the worker keeps updating", async () => {
  const running = task("running");
  const pinned = { ...running, pin_position: 0 };

  const { controller, transport, write, change } = await holdPinChange(
    pinned,
    false,
  );

  const current = () => controller.getSnapshot().tasks[0];
  expect(current()?.pin_position).toBeUndefined();
  const repinned = vi.fn();

  controller.subscribe(() => {
    if (current()?.pin_position !== undefined) repinned();
  });

  controller.applyScope({ ...transport.context, tasks: [pinned] }, false);
  const updated = { ...pinned, turn: 2 };
  transport.tasks = [updated];
  await controller.refresh();
  expect(current()?.turn).toBe(2);

  const deliver = await holdList(controller, transport);
  write.resolve({ task_ids: [running.id], skipped: [] });
  await change;
  transport.tasks = [{ ...running, turn: 3 }];
  await deliver();
  expect(current()?.turn).toBe(3);
  expect(repinned).not.toHaveBeenCalled();
});

test("a failed pin keeps other pins received during the write", async () => {
  const first = task("first");

  const { controller, transport, write, change } = await holdPinChange(
    first,
    true,
  );

  transport.tasks = [first, { ...task("other"), pin_position: 0 }];
  await controller.refresh();
  expect(controller.getSnapshot().tasks[0]?.pin_position).toBeDefined();
  write.reject(new Error("Pin failed"));
  await expect(change).rejects.toThrow("Pin failed");
  expect(controller.getSnapshot().tasks).toEqual(transport.tasks);
});

test("refreshes during and after a save keep the preview's wrap choice", async () => {
  const { controller, transport } = setup();
  await controller.start();

  const settings = () => controller.getSnapshot().panelSettings;
  const seen = [settings().changes_wrap_lines];

  controller.subscribe(() => {
    const wrapped = settings().changes_wrap_lines;
    if (seen.at(-1) !== wrapped) seen.push(wrapped);
  });

  const write = transport.holdNext("update_settings");
  const saving = controller.panelSettings.set("changes_wrap_lines", true);
  await write.started;
  expect(settings().changes_wrap_lines).toBe(true);

  const old = { ...panelSettingsDefaults, row_icons: true };
  transport.handler = (name) => (name === "view.settings" ? old : undefined);
  await controller.refresh();
  expect(settings().row_icons).toBe(true);

  const read = transport.holdNext("view.settings");
  const refreshing = controller.refresh();
  await read.started;
  const saved = { ...old, changes_wrap_lines: true };
  transport.handler = (name) => (name === "view.settings" ? saved : undefined);
  write.resolve({ values: { panel: saved } });
  await saving;
  read.resolve(old);
  await refreshing;
  expect(seen).toEqual([false, true]);
});

const projectReads = (transport: FakeTransport) =>
  transport.calls.filter(
    (call) => call.name === "list_workers" && call.args.repository,
  ).length;

const projectReady = (controller: Controller) =>
  controller.getSnapshot().projectWorkers["/repo"]?.[0]?.readiness?.ready;

test("a pending project read is shared, dropped once the global workers change, and kept until replaced", async () => {
  const { controller, transport } = setup();

  let ready = false;
  const projectRead = deferred<unknown>();

  transport.handler = (name, args) => {
    if (name !== "list_workers") return undefined;
    if (args.repository && !ready) return projectRead.promise;

    return [claudeWorker(ready)];
  };

  await controller.start();
  void controller.projectWorkerReads.load("/repo");
  void controller.projectWorkerReads.load("/repo");
  assert.equal(projectReads(transport), 1);

  // Claude becoming ready drops the pending read, which arrives stale.
  ready = true;
  await controller.refresh();
  projectRead.resolve([]);
  await flush();
  assert.deepEqual(controller.getSnapshot().projectWorkers, {});

  void controller.projectWorkerReads.load("/repo");
  await flush();
  assert.equal(projectReads(transport), 2);

  assert.equal(projectReady(controller), true);

  // Forms keep the folder's workers until the reread a change calls for lands.
  transport.projects = [{ repository: "/repo", kind: "repository" }];
  await controller.refresh();
  await flush();
  assert.equal(controller.getSnapshot().projects.length, 1);
  assert.equal(projectReady(controller), true);
});

test("a project's workers are read each time a form asks, and a failed read keeps what it showed", async () => {
  const { controller, transport } = setup();

  const answers: (() => unknown)[] = [
    () => [claudeWorker(false)],
    () => Promise.reject(new Error("Service restarting")),
  ];

  transport.handler = (name, args) => {
    if (name !== "list_workers") return undefined;

    return args.repository ? answers.shift()?.() : [claudeWorker(true)];
  };

  await controller.start();
  await controller.projectWorkerReads.load("/repo");
  assert.equal(projectReady(controller), false);

  await controller.projectWorkerReads.load("/repo");
  assert.equal(projectReads(transport), 2);
  assert.equal(projectReady(controller), false);

  // Refreshes leave project reads to the forms.
  await controller.refresh();
  await flush();
  assert.equal(projectReads(transport), 2);

  // A failed first read has no scoped choices to keep, so the form offers retry.
  answers.push(
    () => Promise.reject(new Error("Disconnected")),
    () => [claudeWorker(true)],
  );

  await controller.projectWorkerReads.load("/fresh");

  assert.ok(
    controller.getSnapshot().projectWorkers["/fresh"]?.[0]
      ?.model_discovery_error,
  );

  await controller.projectWorkerReads.load("/fresh", true);

  assert.equal(
    controller.getSnapshot().projectWorkers["/fresh"]?.[0]
      ?.model_discovery_error,
    undefined,
  );

  assert.deepEqual(transport.calls.at(-1)?.args, {
    repository: "/fresh",
    catalog: "refresh",
  });
});

test("workers are read for the panel's project, and a recheck wins over an older read", async () => {
  const { controller, transport } = setup();
  const older = deferred<unknown>();

  transport.handler = (name, { repository, catalog }) => {
    if (name !== "list_workers") return undefined;
    if (repository !== "/repo") return [claudeWorker(false)];

    return catalog === "refresh" ? [claudeWorker(true)] : older.promise;
  };

  await controller.start();

  controller.applyScope(
    { panel_scope: { conversation_id: null, repository: "/repo" } },
    false,
  );

  // A sign-out outside this project says nothing about it.
  assert.equal(controller.getSnapshot().workers[0]?.readiness, undefined);

  const read = controller.workerReads.refresh();
  await controller.workerReads.refresh(true);
  older.reject(new Error("Stale read failed"));
  await read;
  assert.equal(controller.getSnapshot().workers[0]?.readiness?.ready, true);

  // A form on the same project keeps that readiness when its own read fails.
  await controller.projectWorkerReads.load("/repo");

  assert.equal(projectReady(controller), true);
});
