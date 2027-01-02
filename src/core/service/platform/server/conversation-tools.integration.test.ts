import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, onTestFinished, test, vi } from "vitest";

import { fixtureProvider } from "../../../../../dev/service/fixture-provider-test-helpers.ts";
import { FixtureProvider } from "../../../../../dev/service/fixture-provider.ts";
import { testHost } from "../../../../../tests/support/helpers.ts";
import { testTask } from "../../../../../tests/support/task.ts";
import type { PlanUsage } from "../../../shared/providers/plan-usage.ts";
import { panelSettingsDefaults } from "../../../shared/settings/settings-schema.ts";
import { SendRejectedError } from "../../../shared/tasks/conversation/send-errors.ts";
import type { Task } from "../../../shared/tasks/model.ts";
import type {
  QueuePlacement,
  QueueRemoval,
  QueueRestore,
} from "../../../shared/tasks/queue-state.ts";
import type {
  PanelTask,
  TaskSummary,
} from "../../../shared/tasks/task-list.ts";
import type { TaskPreviews } from "../../../shared/tasks/task-previews.ts";
import type {
  PlanUsageReader,
  Provider,
  RunContext,
} from "../../features/providers/types.ts";
import {
  pendingInput,
  setup as setupControl,
  until,
} from "../../features/tasks/runtime/control-test-harness.ts";
import type { Control } from "../../features/tasks/runtime/control.ts";
import { captureTiming } from "../../features/tasks/runtime/timing-test-harness.ts";
import { sendRef } from "../../features/tasks/runtime/timing.ts";
import { withLogContext } from "../logging/logger.ts";
import { callTool, definitions } from "./tools.ts";
import type { ToolRequest } from "./tools/definition.ts";

async function setup(provider: Provider = fixtureProvider()) {
  const { c, store, repo } = await setupControl(provider);

  const parent = <T>(
    name: string,
    args: Record<string, unknown>,
    request?: ToolRequest,
  ) =>
    callTool(c, "alice", name, args, testHost, "parent", request) as Promise<T>;

  const user = <T>(name: string, args: Record<string, unknown>) =>
    callTool(c, "alice", name, args, testHost, "user") as Promise<T>;

  const start = (description: string) =>
    parent<Task>("start_task", {
      provider: "fixture",
      description,
      workspace_strategy: "worktree",
      repository: repo,
    });

  /** Stores a task without running it. */
  const save = (id: string, fields: Partial<Task>) => {
    const task = testTask({ id, status: "completed", ...fields });
    store.save(task);

    return task;
  };

  return { c, store, parent, user, start, save, repo };
}

/** A fixture worker whose account has plan usage. */
const metered = (planUsage: Partial<PlanUsageReader>): Provider =>
  Object.assign(fixtureProvider(), {
    planUsage: {
      current: () => undefined,
      refreshNow: async () => "unavailable" as const,
      watch() {},
      ...planUsage,
    },
  });

type StreamingOptions = {
  finished: Promise<void>;
  growDraft?: Promise<void>;
};

class Streaming extends FixtureProvider {
  constructor(private readonly options: StreamingOptions) {
    super();
  }

  override async run(c: RunContext) {
    c.delta("msg_live", "Half ");

    if (this.options.growDraft) {
      await this.options.growDraft;
      c.delta("msg_live", "a reply");
    }

    await this.options.finished;

    if (this.options.growDraft) {
      c.emit("agent.message", {
        role: "assistant",
        text: "Half a reply, done.",
        raw_response: { message: { id: "msg_live" } },
      });
    }

    return { reply: this.options.growDraft ? "Half a reply, done." : "Done." };
  }
}

type Messages = {
  messages: {
    id: string;
    kind: string;
    from: string;
    text: string;
    wrap_up?: unknown;
  }[];
  next_cursor: number;
  status: string;
  turn: number;
  running: boolean;
  pending_input: unknown;
  queued_messages: number;
};

test("tools reject unknown fields, and their names mark app-only tools and fit the host name budget", async () => {
  const tools = definitions({} as Control, "alice", testHost);

  for (const [name, d] of Object.entries(tools)) {
    assert.equal(!!d.userOnly, name.startsWith("app_"), name);

    // Hosts qualify names as mcp__subx__<tool>, with an 11-character prefix,
    // within a 64-character function-name limit.
    if (!d.userOnly) assert.ok(name.length <= 53, name);

    // A dropped field would change what the call does without an error.
    assert.match(
      String(d.schema.safeParse({ unknown_field: 1 }).error),
      /Unrecognized key.*unknown_field/,
      name,
    );
  }

  await expect(
    callTool({} as Control, "alice", "app_save_settings_file", {}, testHost),
  ).rejects.toThrow(/User tools require a user interface/);
});

test("a parent reads replies by long poll and sends follow-ups as messages", async () => {
  const { store, parent, user, start } = await setup();

  const t = await start("Review the parser");
  assert.equal(t.created_by, "parent");

  // Waits until the turn ends, then returns its complete messages.
  const first = await parent<Messages>("list_messages", {
    task_id: t.id,
    wait_seconds: 5,
  });

  await until(() => store.get(t.id, "alice").status === "completed");

  const all = await parent<Messages>("list_messages", {
    task_id: t.id,
  });

  assert.ok(first.messages.length >= 1);

  assert.deepEqual(all.messages[0], {
    ...all.messages[0],
    id: "request",
    kind: "request",
    from: "parent",
  });

  const last = all.messages.at(-1);
  assert.ok(last);
  assert.match(last.text, /Fixture task completed/);
  assert.equal(last.kind, "reply");
  assert.equal(all.running, false);

  // Nothing after the cursor: an immediate read is empty, and a wait
  // returns at its end.
  const quiet = await parent<Messages>("list_messages", {
    task_id: t.id,
    after: all.next_cursor,
    wait_seconds: 0.2,
  });

  assert.deepEqual(quiet.messages, []);
  assert.equal(quiet.next_cursor, all.next_cursor);

  const listed = async (args: Record<string, unknown> = {}) =>
    (
      await parent<TaskSummary[]>("list_tasks", {
        scope: "all",
        ...args,
      })
    ).find((task) => task.id === t.id);

  const panelList = async (args: Record<string, unknown>) =>
    (
      await user<{ tasks: PanelTask[] }>("app_list_tasks", {
        conversation_id: null,
        ...args,
      })
    ).tasks.map((task) => task.id);

  // Both lists share one archive filter that leaves archived tasks out by
  // default. The panel's also keeps tasks it names.
  await parent("set_tasks_archived", { task_ids: [t.id], archived: true });
  assert.equal(await listed(), undefined);
  assert.ok((await listed({ archived: "include" }))?.archived_at);
  assert.ok((await listed({ archived: "only" }))?.archived_at);
  assert.deepEqual(await panelList({}), []);

  assert.deepEqual(await panelList({ include: [t.id] }), [t.id]);

  const [panelTask] = (
    await user<{ tasks: PanelTask[] }>("app_list_tasks", {
      conversation_id: null,
      archived: "only",
    })
  ).tasks;

  assert.ok(panelTask?.archived_at);
  assert.equal(panelTask.description, "Review the parser");
  const json = JSON.parse(JSON.stringify(panelTask)) as Partial<Task>;
  assert.ok(!("context" in json));

  const sent = await parent<{ message_id: string; state: string }>(
    "send_message",
    { task_id: t.id, message: "Check the lexer too" },
  );

  assert.equal(sent.state, "started");
  assert.equal((await listed())?.archived_at, undefined);

  const next = await parent<Messages>("list_messages", {
    task_id: t.id,
    after: all.next_cursor,
    wait_seconds: 5,
  });

  assert.deepEqual(next.messages[0], {
    ...next.messages[0],
    id: sent.message_id,
    from: "parent",
    text: "Check the lexer too",
  });

  // The task and list show the turn, queue and latest reply.
  await until(() => store.get(t.id, "alice").status === "completed");

  const task = await parent<Task & { reply: { turn: number; text: string } }>(
    "get_task",
    { task_id: t.id },
  );

  assert.equal(task.turn, 2);
  assert.deepEqual(task.queue, []);
  assert.equal(task.reply.turn, 2);

  // A summary leaves out the request, context and conversation.
  assert.deepEqual(await listed(), {
    id: t.id,
    title: t.title,
    status: "completed",
    repository: t.repository,
    worker_profile: t.worker_profile,
    turn: 2,
    reply: task.reply,
    queued_messages: 0,
  } satisfies TaskSummary);
});

test("a parent reads the worker's wrap-up on its reply and in the task list", async () => {
  const { store, parent, start } = await setup();

  const t = await start("Cache prices [fixture:wrap-up ask=true blocked=true]");

  await until(() => store.get(t.id, "alice").status === "completed");

  const { messages } = await parent<Messages>("list_messages", {
    task_id: t.id,
  });

  const reply = messages.at(-1);

  const wrapUp = {
    recap:
      "The fixture turn finished its simulated work. Nothing was changed or verified.",
    ask: "Apply the fixture fix?",
    actions: [{ label: "Yes, apply it" }, { label: "Not now" }],
    blocked: true,
  };

  assert.deepEqual(reply?.wrap_up, wrapUp);

  const [summary] = await parent<TaskSummary[]>("list_tasks", {
    scope: "all",
  });

  assert.deepEqual(
    {
      recap: summary?.reply?.recap,
      ask: summary?.reply?.ask,
      blocked: summary?.reply?.blocked,
    },
    { recap: wrapUp.recap, ask: wrapUp.ask, blocked: true },
  );

  const { tasks } = await parent<{ tasks: { blocked?: boolean }[] }>(
    "list_tasks",
    { scope: "all", mode: "compact" },
  );

  assert.equal(tasks[0]?.blocked, true);
});

test("list_tasks and get_usage cover this chat, its project in every chat, or everything", async () => {
  const { parent, user, save, repo } = await setup();
  const chat = { conversation_id: "chat", repository: repo };

  save("done", chat);
  save("old", chat);
  save("failed", { ...chat, status: "failed" });
  save("worktree", { conversation_id: "other", project: repo });
  save("elsewhere", { conversation_id: "other", project: "/other" });
  save("private", { ...chat, owner: "bob" });
  await user("set_tasks_archived", { task_ids: ["old"], archived: true });

  const host = {
    conversation: "chat",
    directory: pathToFileURL(join(repo, "src")).href,
  };

  await mkdir(join(repo, "src"), { recursive: true });

  const count = (args: Record<string, unknown>, request: ToolRequest = host) =>
    parent<{ total: number }>(
      "list_tasks",
      { mode: "counts", archived: "include", ...args },
      request,
    );

  assert.deepEqual(await count({}), {
    filters: { scope: "chat", archived: "include", project: undefined },
    total: 3,
    by_status: { completed: 2, failed: 1 },
    by_archive: { unarchived: 2, archived: 1 },
  });

  expect(await count({ scope: "project" })).toMatchObject({
    filters: { scope: "project", project: repo },
    total: 4,
  });

  expect(
    await count({ scope: "project", project: "/other" }, {}),
  ).toMatchObject({ total: 1 });

  // Agents often pass the folder they work in, which can be a worktree.
  const worktree = join(repo, "worktree");
  execFileSync("git", ["-C", repo, "worktree", "add", "--detach", worktree]);

  expect(
    await count({ scope: "project", project: worktree }, {}),
  ).toMatchObject({ filters: { project: repo }, total: 4 });

  expect(await count({ scope: "all" }, {})).toMatchObject({ total: 5 });

  // The returned filters name the project, and still fit the cursor.
  const page = (args: Record<string, unknown>) =>
    parent<{ filters: object; tasks: unknown[]; next_cursor?: string }>(
      "list_tasks",
      { mode: "compact", limit: 2, ...args },
      host,
    );

  const first = await page({ scope: "project" });

  expect(
    await page({ ...first.filters, cursor: first.next_cursor }),
  ).toMatchObject({ tasks: [{}] });

  // An empty list would look like there are no tasks.
  await expect(count({}, {})).rejects.toThrow("ID is unknown");

  await expect(count({ scope: "project" }, {})).rejects.toThrow(
    "project is unknown",
  );

  await expect(count({ project: "/other" })).rejects.toThrow("scope project");

  const usage = (args: Record<string, unknown>) =>
    parent("get_usage", { mode: "history", ...args }, host);

  expect(await usage({ scope: "project" })).toMatchObject({
    filters: { project: repo },
  });

  // A named task needs no scope, even from another chat.
  expect(await usage({ task_id: "elsewhere" })).toMatchObject({
    filters: { task_id: "elsewhere" },
  });
});

test("marking listed tasks read leaves later replies and other owners' tasks alone", async () => {
  const { store, parent, save } = await setup();
  const mine = save("mine", {});
  const other = save("other", {});
  const theirs = save("private", { owner: "bob" });

  const reply = (task: Task) =>
    store.event(task, "agent.reply", { text: "Reply", turn: 1 });

  const first = reply(mine);
  reply(theirs);

  const unread = async () => {
    const { tasks } = await parent<{ tasks: Record<string, unknown>[] }>(
      "list_tasks",
      { scope: "all", mode: "compact", unread: true },
    );

    return tasks.map(({ id, last_activity }) => [id, last_activity]);
  };

  const mark = (...changes: Record<string, unknown>[]) =>
    parent("set_tasks_read", { changes });

  expect(await unread()).toEqual([[mine.id, first.id]]);
  const second = reply(mine);
  const change = { read: true, event_id: first.id };
  const revision = store.revision("alice");

  expect(
    await mark(
      { task_id: mine.id, ...change },
      { task_id: theirs.id, ...change },
    ),
  ).toEqual({
    tasks: [{ task_id: mine.id, unread: true, through: first.id }],
    skipped: [theirs.id],
    next_step: expect.any(String),
  });

  expect(store.readState(theirs.id).through).toBe(0);
  expect(store.revision("alice")).not.toBe(revision);

  await mark({ task_id: mine.id, read: true, event_id: second.id });
  expect(await unread()).toEqual([]);
  await expect(mark({ task_id: mine.id, read: true })).rejects.toThrow();

  expect(
    await mark(
      { task_id: other.id, read: true, event_id: 0 },
      { task_id: mine.id, read: false },
    ),
  ).not.toHaveProperty("next_step");

  expect(await unread()).toEqual([[mine.id, second.id]]);
});

test("list_tasks pages through the tasks its filters match and refuses a cursor that doesn't fit", async () => {
  const { store, parent, save } = await setup();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01T23:00Z") });
  onTestFinished(() => void vi.useRealTimers());

  const match = {
    repository: "/linked",
    project: "/repo",
    title: "Fix login",
  };

  // Each of these fails one condition.
  save("stale", match);
  vi.setSystemTime(new Date("2026-01-02T00:00Z"));
  save("elsewhere", { ...match, project: "/other" });
  save("unrelated", { ...match, title: "Fix logout" });
  const unseen = save("unseen", match);
  store.event(unseen, "agent.reply", { text: "Done", turn: 1 });

  // All made at the same time, so only the order they were made in differs.
  for (const id of ["first", "second", "third"]) save(id, match);

  const page = async (args: Record<string, unknown>) => {
    const { tasks, next_cursor } = await parent<{
      tasks: { id: string }[];
      next_cursor?: string;
    }>("list_tasks", {
      scope: "project",
      project: "/repo",
      search: "LOGIN",
      updated_since: "2026-01-01T16:00:00-08:00",
      unread: false,
      limit: 2,
      ...args,
    });

    return { ids: tasks.map((task) => task.id), cursor: next_cursor };
  };

  const { ids, cursor } = await page({ mode: "compact" });
  assert.deepEqual(ids, ["third", "second"]);

  save("later", match);

  assert.deepEqual(await page({ cursor }), {
    ids: ["first"],
    cursor: undefined,
  });

  for (const args of [{ cursor, unread: true }, { cursor: `1${cursor}` }]) {
    await expect(page(args)).rejects.toThrow(/cursor is invalid/);
  }
});

test("a confirmed rejected send preserves its message and permits changed delivery", async () => {
  const { store, user, start } = await setup();

  const task = await start("[input]");
  await until(() => !!store.get(task.id, "alice").pending_input);

  const rejected = await user("app_send_message", {
    task_id: task.id,
    message: "Next",
    delivery: "steer",
    request_id: "rejected-steer",
  }).catch((error: unknown) => error);

  expect(rejected).toBeInstanceOf(SendRejectedError);

  expect(rejected).toHaveProperty(
    "message",
    "The worker is waiting for input, so it can't be steered. Answer its request, or queue the message.",
  );

  const queued = await user("app_send_message", {
    task_id: task.id,
    message: "Next",
    delivery: "queue",
    request_id: "new-queue",
  });

  expect(queued).toMatchObject({ state: "queued" });
  expect(store.get(task.id, "alice").queue).toHaveLength(1);
});

test("delivery and sender follow the calling tool", async () => {
  const { store, parent, user, start } = await setup();

  const t = await start("[input]");

  await until(() => !!store.get(t.id, "alice").pending_input);

  await assert.rejects(
    parent("send_message", { task_id: t.id, message: "Steer" }),
    /waiting for input/,
  );

  const queued = await parent<{ message_id: string; state: string }>(
    "send_message",
    { task_id: t.id, message: "Queued by parent", delivery: "queue" },
  );

  assert.equal(queued.state, "queued");

  const mine = await user<{ message_id: string }>("app_send_message", {
    task_id: t.id,
    message: "Queued by user",
    delivery: "queue",
  });

  assert.deepEqual(
    store.get(t.id, "alice").queue.map((m) => m.from),
    ["parent", "user"],
  );

  assert.equal(
    (await parent<Messages>("list_messages", { task_id: t.id }))
      .queued_messages,
    2,
  );

  await parent("edit_queued_message", {
    task_id: t.id,
    message_id: mine.message_id,
    message: "By parent",
  });

  await parent("remove_queued_messages", {
    task_id: t.id,
    message_ids: [queued.message_id],
  });

  expect(store.get(t.id, "alice").queue).toEqual([
    {
      id: mine.message_id,
      message: "By parent",
      from: "user",
      delivery: "queue",
    },
  ]);

  // Interrupt pauses the queue; resume starts it.
  await parent("interrupt_task", { task_id: t.id });
  assert.equal(store.get(t.id, "alice").queue_paused, true);
  await parent("resume_queue", { task_id: t.id });
  await until(() => store.get(t.id, "alice").status === "completed");
  assert.equal(store.get(t.id, "alice").turn, 2);
});

test("undo restores removed queued messages with their identity, and never starts a turn", async () => {
  const { c, store, parent, user, start } = await setup();

  const t = await start("[input]");
  await until(() => !!store.get(t.id, "alice").pending_input);

  const queue = async (send: typeof user, tool: string, message: string) =>
    (
      await send<{ message_id: string }>(tool, {
        task_id: t.id,
        message,
        delivery: "queue",
      })
    ).message_id;

  const first = await queue(parent, "send_message", "From parent");
  const second = await queue(user, "app_send_message", "From user");
  const third = await queue(user, "app_send_message", "Last");

  await user("edit_queued_message", {
    task_id: t.id,
    message_id: first,
    message: "Edited parent note",
  });

  const queued = () => store.get(t.id, "alice").queue;
  const before = queued();

  const remove = (...ids: string[]) =>
    parent<QueueRemoval>("remove_queued_messages", {
      task_id: t.id,
      message_ids: ids,
    });

  const restore = (messages: QueuePlacement[]) =>
    parent<QueueRestore>("remove_queued_messages", {
      task_id: t.id,
      restore: messages,
    });

  await remove(first);
  await expect(remove(first)).rejects.toThrow(/no longer queued/);

  // An ID the agent miscopied changes nothing.
  const miscopied = { message_id: "msg_typo", index: 1 };

  await expect(
    restore([{ message_id: first, index: 0 }, miscopied]),
  ).rejects.toThrow(/no message msg_typo/);

  // Only a removed message goes back, and only once.
  const { restored } = await restore([
    { message_id: first, index: 0 },
    { message_id: first, index: 0 },
    { message_id: second, index: 0 },
  ]);

  expect(restored).toEqual([first]);

  expect(queued()).toEqual(before);
  expect(store.get(t.id, "alice").queue_paused).toBeUndefined();

  await remove(third);

  // Clearing skips a message that already left and spares a later one.
  const later = await queue(user, "app_send_message", "Later");
  await expect(remove(first, "msg_typo")).rejects.toThrow(/msg_typo/);
  const { removed } = await remove(first, second, third);

  expect(removed).toEqual([
    { message_id: first, index: 0 },
    { message_id: second, index: 1 },
  ]);

  expect(queued().map((m) => m.id)).toEqual([later]);
  await remove(later);

  await user("app_respond", {
    task_id: t.id,
    request_id: pendingInput(store, t.id).id,
    type: "question",
    answers: {},
  });

  await until(() => store.get(t.id, "alice").status === "completed");
  const turn = store.get(t.id, "alice").turn;

  // Messages queued again bring an archived task back to the lists.
  await user("set_tasks_archived", { task_ids: [t.id], archived: true });
  const archived = () => !!c.store.find(t.id, "alice", "only");
  expect(archived()).toBe(true);

  await restore([...removed, { message_id: third, index: 2 }]);

  const idle = store.get(t.id, "alice");

  expect(queued()).toEqual(before);
  expect(idle.queue_paused).toBe(true);
  expect(idle.status).toBe("completed");
  expect(idle.turn).toBe(turn);
  expect(archived()).toBe(false);
});

test("the task list prefers measured quota and reports unavailable quota when no reading remains", async () => {
  const { c, user } = await setup();

  await user("app_update_settings", {
    set: { panel: { plan_usage_meter: true } },
  });

  let reading: PlanUsage | null = null;

  c.providers.set("codex", metered({ current: () => reading }));

  const home = async () =>
    (
      await user<{ view: { plan_usage?: PlanUsage } }>("app_wait_for_updates", {
        view: { list: {} },
      })
    ).view.plan_usage;

  expect(await home()).toBeUndefined();

  reading = { provider: "codex", windows: [] };
  expect(await home()).toEqual(reading);

  const measured = {
    provider: "claude",
    read_at: 1,
    windows: [{ id: "five_hour", label: "5h", utilization: 0 }],
  };

  c.providers.set("claude", metered({ current: () => measured }));

  expect(await home()).toEqual(measured);
});

test("chat and the panel read each worker's plan limits with the meter off, even when one has none", async () => {
  const { c, parent, user } = await setup();

  const reading: PlanUsage = {
    stale: true,
    read_at: 0,
    windows: [
      { id: "five_hour", label: "5h", utilization: 1.07, resetsAt: 3600 },
      { id: "seven_day", label: "7d", utilization: 0.42 },
    ],
  };

  c.providers.set("claude", metered({ refreshNow: async () => reading }));
  c.providers.set("codex", metered({ refreshNow: async () => "signed_out" }));

  const codex = {
    provider: "codex",
    status: "signed_out",
    message: expect.stringContaining("codex login"),
  };

  expect(await parent("get_usage", {})).toMatchObject({
    worker_accounts: [
      {
        provider: "claude",
        status: "stale",
        read_at: new Date(0).toString(),
        limits: [
          {
            used_percent: 107,
            remaining_percent: 0,
            resets_at: new Date(3_600_000).toString(),
          },
          { used_percent: 42, remaining_percent: 58 },
        ],
      },
      codex,
    ],
  });

  expect(await user("get_usage", { provider: "codex" })).toEqual({
    worker_accounts: [codex],
  });
});

test("get_usage splits days by time zone and counts missing figures", async () => {
  const { store, parent, save } = await setup();
  const task = save("task", { turn: 0 });

  const start = (run_started_at?: string) =>
    store.save(Object.assign(task, { turn: task.turn + 1, run_started_at }));

  const end = (runtime_ms: number, cost_usd: number) =>
    store.event(task, "task.turn_ended", {
      turn: task.turn,
      outcome: "completed",
      runtime_ms,
      cost_usd,
    });

  // 23:30 in New York.
  start("2026-03-02T04:30:00.000Z");
  end(60_000, 0.5);

  // A restart lost this turn before its worker started.
  start();

  // A restart lost this turn's end.
  start("2026-03-02T04:45:00.000Z");

  // Zero runtime is a measurement, but zero cost is a missing one.
  start("2026-03-02T06:00:00.000Z");
  end(0, 0);

  const { groups } = await parent<{ groups: unknown }>("get_usage", {
    scope: "all",
    mode: "history",
    group_by: "day",
    time_zone: "America/New_York",
  });

  expect(groups).toEqual([
    {
      day: "2026-03-02",
      tasks: 1,
      turns: 1,
      summed_runtime_ms: 0,
      gaps: { turns_without_cost: 1 },
    },
    {
      day: "2026-03-01",
      tasks: 1,
      turns: 2,
      summed_runtime_ms: 60_000,
      cost_usd: 0.5,
      gaps: { turns_without_runtime: 1, turns_without_cost: 1 },
    },
  ]);
});

test("a reply streams as a draft the panel and parent can read, and only the finished message is stored", async () => {
  const finished = Promise.withResolvers<void>();
  const growDraft = Promise.withResolvers<void>();

  const { c, store, parent, user, start } = await setup(
    new Streaming({ finished: finished.promise, growDraft: growDraft.promise }),
  );

  try {
    const t = await start("Write");
    await until(() => c.drafts.get(t.id)?.text === "Half ");

    // Waits for the draft to grow past what the panel has.
    const pending = user<{ draft: unknown; running: boolean }>(
      "app_wait_for_updates",
      {
        after: store.revision("alice"),
        draft: { task_id: t.id, message_id: "msg_live", after_length: 5 },
        wait_ms: 5000,
      },
    );

    growDraft.resolve();
    const read = await pending;

    assert.deepEqual(read, {
      revision: store.revision("alice"),
      draft: { message_id: "msg_live", text: "Half a reply" },
      running: true,
    });

    // Task reads include it as a fallback.
    assert.deepEqual(
      (await parent<{ draft: unknown }>("get_task", { task_id: t.id })).draft,
      read.draft,
    );

    // A parent's read that waits out its time includes it.
    const messages = await parent<Messages & { draft?: unknown }>(
      "list_messages",
      { task_id: t.id, after: store.lastEventId(t.id), wait_seconds: 0.1 },
    );

    assert.deepEqual(messages.messages, []);
    assert.deepEqual(messages.draft, read.draft);

    // Storing the message, which clears the draft, ends a waiting read.
    const before = store.revision("alice");

    const cleared = user<{ revision: string; draft: unknown }>(
      "app_wait_for_updates",
      {
        after: before,
        draft: { task_id: t.id, message_id: "msg_live", after_length: 12 },
        wait_ms: 5000,
      },
    );

    finished.resolve();
    const woken = await cleared;
    assert.ok(woken.draft === null || woken.revision !== before);
    await until(() => c.drafts.get(t.id) === undefined);

    assert.equal(
      (
        await user<{ draft: unknown }>("app_wait_for_updates", {
          draft: { task_id: t.id },
        })
      ).draft,
      null,
    );

    await until(() => store.get(t.id, "alice").status === "completed");
    assert.equal(c.drafts.get(t.id), undefined);

    // Deltas never reach the event log.
    assert.ok(
      !store.events(t.id, "alice").some((e) => e.type.includes("delta")),
    );
  } finally {
    growDraft.resolve();
    finished.resolve();
  }
});

test("an update wait returns once the owner's revision changes, and a change ends its draft wait", async () => {
  const finished = Promise.withResolvers<void>();

  const { c, store, user, start } = await setup(
    new Streaming({ finished: finished.promise }),
  );

  type Update = { revision: string; draft?: unknown; running?: boolean };

  const wait = (args: Record<string, unknown>) =>
    user<Update>("app_wait_for_updates", args);

  try {
    const t = await start("Write");
    await until(() => c.drafts.get(t.id)?.text === "Half ");

    // Without a revision, or with another boot's, it returns at once.
    const { revision } = await wait({ wait_ms: 5000 });
    assert.equal(revision, store.revision("alice"));

    assert.deepEqual(await wait({ after: "restarted:0", wait_ms: 5000 }), {
      revision,
    });

    // Another owner's change doesn't wake it.
    const started = Date.now();
    const quiet = wait({ after: revision, wait_ms: 20 });
    store.save({ ...store.get(t.id, "alice"), id: "other", owner: "bob" });
    assert.deepEqual(await quiet, { revision });
    assert.ok(Date.now() - started >= 15);

    // The owner's change ends a draft wait, with the draft unchanged.
    const waiting = wait({
      after: revision,
      draft: { task_id: t.id, message_id: "msg_live", after_length: 5 },
      wait_ms: 5000,
    });

    await user("rename_task", { task_id: t.id, title: "Renamed" });
    const changed = await waiting;
    assert.notEqual(changed.revision, revision);

    assert.deepEqual(changed, {
      revision: store.revision("alice"),
      draft: { message_id: "msg_live", text: "Half " },
      running: true,
    });

    // A target whose turn has ended still waits for the revision.
    finished.resolve();
    await until(() => store.get(t.id, "alice").status === "completed");
    const ended = store.revision("alice");
    const idleStart = Date.now();

    assert.deepEqual(
      await wait({ after: ended, draft: { task_id: t.id }, wait_ms: 20 }),
      { revision: ended, draft: null, running: false },
    );

    assert.ok(Date.now() - idleStart >= 15);

    // Another owner's task has no draft to show.
    assert.deepEqual(
      await callTool(
        c,
        "bob",
        "app_wait_for_updates",
        { draft: { task_id: t.id } },
        testHost,
        "user",
      ),
      { revision: store.revision("bob"), draft: null, running: false },
    );
  } finally {
    finished.resolve();
  }
});

test("an update wait returns the panel view as of its revision, except for draft growth alone", async () => {
  const finished = Promise.withResolvers<void>();
  const growDraft = Promise.withResolvers<void>();

  const { c, store, parent, user, repo } = await setup(
    new Streaming({ finished: finished.promise, growDraft: growDraft.promise }),
  );

  type Update = {
    revision: string;
    draft?: unknown;
    previews?: TaskPreviews;
    view?: {
      built_at: number;
      json_bytes: number;
      settings: unknown;
      projects: unknown;
      list: { tasks: PanelTask[] };
      chat?: {
        items: { id: string }[];
        next_cursor: number;
        models?: unknown[];
      };
      activity?: { events: { id: number; type: string }[] };
      pending?: unknown;
    };
  };

  const wait = (args: Record<string, unknown>) =>
    user<Update>("app_wait_for_updates", args);

  try {
    const t = await parent<Task>(
      "start_task",
      {
        provider: "fixture",
        description: "Write",
        workspace_strategy: "worktree",
        repository: repo,
      },
      { conversation: "chat" },
    );

    await until(() => c.drafts.get(t.id)?.text === "Half ");

    const parts = {
      list: { conversation_id: "chat" },
      chat: { task_id: t.id, after: 0 },
      activity: { task_id: t.id, after: 0 },
      pending: { conversation_id: "chat" },
    };

    // Models that arrive after a view change the revision.
    await c.taskModels.read(store.get(t.id, "alice"));

    // Without after, it returns at once.
    const first = await wait({
      view: parts,
      previews: { conversation_id: "chat" },
    });

    assert.ok(first.previews);

    const previews = {
      conversation_id: "chat",
      hash: first.previews.hash,
    };

    assert.equal(first.revision, store.revision("alice"));
    assert.ok(first.view);
    const { built_at: builtAt, json_bytes: jsonBytes, ...view } = first.view;
    assert.ok(Math.abs(Date.now() - builtAt) < 10_000);
    assert.equal(jsonBytes, Buffer.byteLength(JSON.stringify(view)));

    assert.deepEqual(view.settings, panelSettingsDefaults);
    assert.deepEqual(view.projects, await user("list_projects", {}));
    assert.deepEqual(view.list, await user("app_list_tasks", parts.list));
    assert.deepEqual(view.pending, { tasks: [] });

    assert.deepEqual(
      view.chat?.items.map((item) => item.id),
      ["request"],
    );

    assert.deepEqual(
      view.activity?.events.map((event) => event.type),
      ["task.queued", "task.started"],
    );

    assert.equal(view.chat?.next_cursor, view.activity?.events.at(-1)?.id);
    assert.ok(view.chat?.models?.length);

    // A wait that runs out returns the view.
    const quiet = await wait({
      after: first.revision,
      previews,
      view: parts,
      wait_ms: 20,
    });

    assert.ok(quiet.view);
    assert.equal(quiet.previews, undefined);

    // Draft growth alone returns the draft without the view.
    const growing = wait({
      after: first.revision,
      previews,
      draft: { task_id: t.id, message_id: "msg_live", after_length: 5 },
      view: parts,
      wait_ms: 5000,
    });

    growDraft.resolve();

    assert.deepEqual(await growing, {
      revision: first.revision,
      draft: { message_id: "msg_live", text: "Half a reply" },
      running: true,
    });

    // A change returns the view as of the new revision.
    const changing = wait({
      after: first.revision,
      previews,
      view: parts,
      wait_ms: 5000,
    });

    await user("rename_task", { task_id: t.id, title: "Renamed" });
    const changed = await changing;
    assert.equal(changed.revision, store.revision("alice"));
    assert.equal(changed.view?.list.tasks[0]?.title, "Renamed");

    assert.equal(changed.previews?.tasks[0]?.title, "Renamed");

    // Saving settings changes the revision, and the view has the new ones.
    const saving = wait({
      after: changed.revision,
      previews: {
        conversation_id: "chat",
        hash: changed.previews.hash,
      },
      view: parts,
      wait_ms: 5000,
    });

    await user("app_update_settings", {
      set: { panel: { row_icons: true } },
    });

    const saved = await saving;
    assert.notEqual(saved.revision, changed.revision);
    assert.equal(saved.previews, undefined);

    assert.deepEqual(saved.view?.settings, {
      ...panelSettingsDefaults,
      row_icons: true,
    });

    // A missing selected task leaves its details out and the rest in.
    const missing = await wait({
      view: {
        ...parts,
        chat: { task_id: "missing" },
        activity: { task_id: "missing" },
      },
    });

    assert.deepEqual(Object.keys(missing.view ?? {}).sort(), [
      "auto_register_chat",
      "built_at",
      "catalog_revision",
      "folder_trust_revision",
      "json_bytes",
      "list",
      "pending",
      "project_reviews",
      "projects",
      "settings",
    ]);
  } finally {
    growDraft.resolve();
    finished.resolve();
  }
});

test("the panel appends its call durations to the timing log", async () => {
  const timing = await captureTiming();
  const { user } = await setup();
  const requestId = "0123456789abcdef0123456789abcdef";
  const taskId = "task_01234567-89ab-cdef-0123-456789abcdef";

  const aggregate = {
    operation: "activity_latest",
    phase: "decode",
    count: 3,
    total_ms: 12,
    max_ms: 7,
    rows: 205,
    groups: 0,
    stale_count: 0,
    error_count: 1,
  };

  for (const record of [
    { operation: "Send the secret plan", duration_ms: 12 },
    { operation: "app_send_message", duration_ms: 1, request_id: "My plan" },
    { operation: "app_send_message", duration_ms: 1, task_id: "My plan" },
    { ...aggregate, phase: "arbitrary prompt" },
    { ...aggregate, rows: -1 },
    { ...aggregate, count: 1.5 },
    { ...aggregate, total_ms: Infinity },
    { ...aggregate, max_ms: 1_000_000_000_001 },
    { ...aggregate, stale_count: 1_000_000_001 },
    { ...aggregate, metadata: "secret input" },
  ]) {
    await expect(
      user("app_record_timing", { records: [record] }),
    ).rejects.toThrow();
  }

  await expect(
    user("app_record_timing", { records: [aggregate], dropped_count: -1 }),
  ).rejects.toThrow();

  // Correlation fields are optional, since some operations have none.
  const recorded = await withLogContext({ request_id: "upload" }, () =>
    user("app_record_timing", {
      records: [
        { operation: "app_send_message", duration_ms: 12.5 },
        {
          operation: "app_send_message",
          duration_ms: 40,
          task_id: taskId,
          request_id: requestId,
          outcome: "success",
          ui_timed_out: true,
        },
        { operation: "interrupt_task", duration_ms: 3, outcome: "error" },
        aggregate,
      ],
      dropped_count: 4,
    }),
  );

  assert.deepEqual(recorded, { recorded: 4 });

  const records = await timing.records();

  expect(records.filter(({ phase }) => phase === "transport")).toEqual([
    expect.objectContaining({
      operation: "app_send_message",
      duration_ms: 12.5,
    }),
    expect.objectContaining({
      task_id: taskId,
      send_ref: sendRef(requestId),
      outcome: "success",
      ui_timed_out: true,
    }),
    expect.objectContaining({ operation: "interrupt_task" }),
  ]);

  // The upload's own HTTP request ID and the raw send ID aren't recorded.
  const text = await readFile(timing.path, "utf8");
  expect(text).not.toContain(requestId);
  expect(text).not.toContain("upload");

  expect(records).toContainEqual(expect.objectContaining(aggregate));

  expect(records).toContainEqual(
    expect.objectContaining({ phase: "panel_reporting", dropped_count: 4 }),
  );
});
