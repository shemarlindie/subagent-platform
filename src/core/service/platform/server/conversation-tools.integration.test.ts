import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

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
import { TurnCheckpoints } from "../../features/tasks/runtime/turn-checkpoints-test-harness.ts";
import { withLogContext } from "../logging/logger.ts";
import { callTool, definitions } from "./tools.ts";

async function setup(provider: Provider = fixtureProvider()) {
  const { c, store, repo } = await setupControl(provider);

  const parent = <T>(name: string, args: Record<string, unknown>) =>
    callTool(c, "alice", name, args, testHost, "parent") as Promise<T>;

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
    callTool({} as Control, "alice", "app_steer_queued_message", {}, testHost),
  ).rejects.toThrow(/User tools require a user interface/);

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
        conversation_id: null,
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
    conversation_id: null,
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
    { conversation_id: null, mode: "compact" },
  );

  assert.equal(tasks[0]?.blocked, true);
});

test("list_tasks counts the tasks in its scope by status and by archive state", async () => {
  const { parent, user, save } = await setup();

  const chat = { conversation_id: "chat" };
  const scope = { ...chat, archived: "include" };

  save("done", chat);
  save("old", chat);
  save("failed", { ...chat, status: "failed" });
  save("elsewhere", { conversation_id: "other" });
  save("private", { ...chat, owner: "bob" });
  await user("set_tasks_archived", { task_ids: ["old"], archived: true });

  assert.deepEqual(await parent("list_tasks", { mode: "counts", ...scope }), {
    scope: { ...scope, repository: null },
    total: 3,
    by_status: { completed: 2, failed: 1 },
    by_archive: { unarchived: 2, archived: 1 },
  });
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
      conversation_id: null,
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

test("the user can steer an existing queued message and its original sender survives", async () => {
  const checkpoints = new TurnCheckpoints(1);

  const { c, store, parent, user, start } = await setup(
    fixtureProvider({ beforeReply: checkpoints.beforeReply }),
  );

  const task = await start("[slow]");
  await checkpoints.ready();

  const queued = await parent<{ message_id: string }>("send_message", {
    task_id: task.id,
    message: "Original parent note",
    delivery: "queue",
  });

  const args = { task_id: task.id, message_id: queued.message_id };

  await expect(
    callTool(c, "bob", "app_steer_queued_message", args, testHost, "user"),
  ).rejects.toThrow(/Task not found/);

  expect(store.get(task.id, "alice").queue).toHaveLength(1);
  await user("app_steer_queued_message", args);
  expect(store.get(task.id, "alice").queue).toEqual([]);

  expect(store.eventsOfTypes(task.id, ["task.instruction"])).toMatchObject([
    {
      data: {
        message_id: queued.message_id,
        message: "Original parent note",
        from: "parent",
        delivery: "steer",
      },
    },
  ]);

  await expect(user("app_steer_queued_message", args)).rejects.toThrow(
    /no longer queued/,
  );
});

test("delivery, sender and queue ownership follow the calling tool", async () => {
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

  await assert.rejects(
    parent("remove_queued_message", {
      task_id: t.id,
      message_id: mine.message_id,
    }),
    /only messages it queued/,
  );

  await user("app_edit_queued_message", {
    task_id: t.id,
    message_id: mine.message_id,
    message: "Edited",
  });

  await parent("remove_queued_message", {
    task_id: t.id,
    message_id: queued.message_id,
  });

  assert.deepEqual(
    store.get(t.id, "alice").queue.map((m) => m.message),
    ["Edited"],
  );

  // Interrupt pauses the queue; resume starts it; clear empties it.
  await parent("interrupt_task", { task_id: t.id });
  assert.equal(store.get(t.id, "alice").queue_paused, true);
  await user("app_resume_queue", { task_id: t.id });
  await until(() => store.get(t.id, "alice").status === "completed");
  assert.equal(store.get(t.id, "alice").turn, 2);
  await user("app_clear_queue", { task_id: t.id });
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

  await user("app_edit_queued_message", {
    task_id: t.id,
    message_id: first,
    message: "Edited parent note",
  });

  const queued = () =>
    store.get(t.id, "alice").queue.map((m) => [m.id, m.message, m.from]);

  const before = queued();

  await user("app_remove_queued_message", {
    task_id: t.id,
    message_id: first,
  });

  // A message the user never removed can't be made up.
  await user("app_restore_queued_messages", {
    task_id: t.id,
    messages: [
      { message_id: first, index: 0 },
      { message_id: "msg_made_up", index: 0 },
      { message_id: second, index: 0 },
    ],
  });

  expect(queued()).toEqual(before);
  expect(store.get(t.id, "alice").queue_paused).toBeUndefined();

  await user("app_clear_queue", {
    task_id: t.id,
    message_ids: [first, third],
  });

  expect(queued()).toEqual([before[1]]);
  await user("app_clear_queue", { task_id: t.id });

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

  await user("app_restore_queued_messages", {
    task_id: t.id,
    messages: before.map(([id], index) => ({ message_id: id, index })),
  });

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

test("get_usage adds up what turns recorded, by local day and task, without reading a provider", async () => {
  const { c, store, parent, save } = await setup();
  const refreshNow = vi.fn(async () => "unavailable" as const);
  c.providers.set("claude", metered({ refreshNow }));

  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());

  /** Runs a turn a minute long that ends as `outcome`, or that a restart lost. */
  const turn = (
    task: Task,
    start: string,
    outcome: "completed" | "interrupted" | undefined,
    results: number[],
    cost: number | null = null,
  ) => {
    vi.setSystemTime(start);
    task.turn++;
    task.run_started_at = new Date().toISOString();
    store.save(task);
    vi.setSystemTime(Date.now() + 60_000);

    for (const input_tokens of results) {
      store.event(task, "agent.completed", {
        usage: {
          input_tokens,
          output_tokens: input_tokens && 1,
          cache_read_input_tokens: input_tokens && 10,
          cache_creation_input_tokens: 0,
        },
      });
    }

    if (!outcome) return;

    store.event(task, "task.turn_ended", {
      turn: task.turn,
      outcome,
      runtime_ms: 60_000,
      cost_usd: cost,
    });
  };

  const chat = { conversation_id: "chat", turn: 0 };
  const claude = save("claude", { ...chat, title: "Claude work" });
  const codex = save("codex", { ...chat, provider: "codex", project: null });
  const other = save("other", { turn: 0 });
  const bob = save("bob", { ...chat, owner: "bob" });

  // 23:30 on Sunday and 00:30 on Monday in New York.
  turn(claude, "2026-03-02T04:30:00.000Z", "completed", [100], 0.5);
  turn(claude, "2026-03-02T05:30:00.000Z", "completed", [200, 300], 0.25);
  // A steer's result arrived before a restart lost the turn's end.
  turn(claude, "2026-03-03T15:00:00.000Z", undefined, [400]);
  // Claude reports zeros for an interrupted turn.
  turn(claude, "2026-03-03T16:00:00.000Z", "interrupted", [0], 0);
  turn(codex, "2026-03-03T17:00:00.000Z", "completed", [5000]);
  turn(other, "2026-03-03T17:00:00.000Z", "completed", [1]);
  turn(bob, "2026-03-03T17:00:00.000Z", "completed", [1]);
  turn(claude, "2026-03-09T04:00:00.000Z", "completed", [9000], 9);

  // A restart lost this turn before its worker started.
  claude.turn++;
  delete claude.run_started_at;
  store.save(claude);

  const week = {
    mode: "history",
    since: "2026-03-02T00:00:00-05:00",
    before: "2026-03-09T00:00:00-04:00",
  };

  const claudeUsage = {
    tasks: 1,
    turns: 3,
    summed_runtime_ms: 120_000,
    tokens: {
      total: 933,
      input: 900,
      cache_read: 30,
      cache_write: 0,
      output: 3,
    },
    cost_usd: 0.25,
    gaps: {
      interrupted_turns: 1,
      unfinished_turns: 1,
      turns_without_tokens: 1,
      turns_without_cost: 2,
    },
  };

  const ranked = await parent<Record<string, unknown>>("get_usage", {
    ...week,
    conversation_id: "chat",
    group_by: "task",
    limit: 1,
  });

  expect(ranked).toMatchObject({
    scope: { conversation_id: "chat", since: "2026-03-02T05:00:00.000Z" },
    totals: { tasks: 2, turns: 4, tokens: { total: 5944 }, cost_usd: 0.25 },
    omitted_groups: 1,
  });

  expect(ranked.groups).toEqual([
    {
      task_id: "codex",
      title: "Review",
      provider: "codex",
      project: "missing",
      tasks: 1,
      turns: 1,
      summed_runtime_ms: 60_000,
      tokens: {
        total: 5011,
        input: 5000,
        cache_read: 10,
        cache_write: 0,
        output: 1,
      },
      gaps: { turns_without_cost: 1 },
    },
  ]);

  // A task's own usage ignores the chat the host fills in.
  expect(
    await parent("get_usage", {
      ...week,
      conversation_id: "elsewhere",
      task_id: "claude",
    }),
  ).toMatchObject({ totals: claudeUsage });

  expect(
    await parent("get_usage", {
      mode: "history",
      task_id: "claude",
      group_by: "day",
      time_zone: "America/New_York",
    }),
  ).toMatchObject({
    groups: [
      { day: "2026-03-09", turns: 1 },
      { day: "2026-03-03", turns: 2 },
      { day: "2026-03-02", turns: 1 },
      { day: "2026-03-01", turns: 1 },
    ],
  });

  expect(
    await parent("get_usage", { ...week, conversation_id: null }),
  ).toMatchObject({ totals: { tasks: 3 } });

  expect(refreshNow).not.toHaveBeenCalled();
});

test("get_usage reports account activity apart from plan limits and tasks", async () => {
  const { c, parent } = await setup();

  const worker = (accountActivity: Provider["accountActivity"]) =>
    Object.assign(fixtureProvider(), { accountActivity });

  c.providers.set(
    "codex",
    worker(async () => [
      { date: "2026-03-01", tokens: 5 },
      { date: "2026-03-04", tokens: 7 },
    ]),
  );

  c.providers.set(
    "other",
    worker(async () => {
      throw new Error("No account");
    }),
  );

  expect(
    await parent("get_usage", { mode: "account_activity", limit: 1 }),
  ).toEqual({
    account_activity: [
      {
        provider: "codex",
        status: "available",
        days: [{ date: "2026-03-04", tokens: 7 }],
      },
      { provider: "other", status: "unavailable" },
    ],
  });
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

    await user("app_rename_task", { task_id: t.id, title: "Renamed" });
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
    const t = await parent<Task>("start_task", {
      provider: "fixture",
      description: "Write",
      workspace_strategy: "worktree",
      repository: repo,
      conversation_id: "chat",
    });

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

    await user("app_rename_task", { task_id: t.id, title: "Renamed" });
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
