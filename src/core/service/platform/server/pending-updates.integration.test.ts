import { join } from "node:path";
import { setImmediate } from "node:timers/promises";

import { expect, test, type TestContext } from "vitest";

import { fixtureProvider } from "../../../../../dev/service/fixture-provider-test-helpers.ts";
import {
  testDirectory,
  testHost,
} from "../../../../../tests/support/helpers.ts";
import { testTask } from "../../../../../tests/support/task.ts";
import type { PendingTaskUpdates } from "../../../shared/tasks/conversation/parent-updates.ts";
import type { Task } from "../../../shared/tasks/model.ts";
import { RATE_LIMIT_WAIT } from "../../../shared/tasks/task-status.ts";
import type { WrapUp } from "../../../shared/tasks/wrap-up-contract.ts";
import type { waitForTasks } from "../../features/tasks/conversation/task-wait.ts";
import { Control } from "../../features/tasks/runtime/control.ts";
import { markRead } from "../../features/tasks/storage/store-test-harness.ts";
import { Store } from "../../features/tasks/storage/store.ts";
import { Workspaces } from "../../features/workspaces/workspace.ts";
import { callTool } from "./tools.ts";
import type { ToolRequest } from "./tools/definition.ts";

async function setup(t: TestContext) {
  const dir = await testDirectory(t, "pending-updates-");
  const store = new Store(":memory:");

  const c = new Control(
    store,
    new Workspaces(join(dir, "worktrees"), []),
    new Map([["fixture", fixtureProvider()]]),
  );

  t.onTestFinished(() => c.close());

  const save = (id: string, patch: Partial<Task> = {}) => {
    const task = testTask({
      id,
      provider: "fixture",
      title: `Task ${id}`,
      conversation_id: "chat",
      status: "completed",
      created_at: "now",
      updated_at: "now",
      created_by: "parent",
      ...patch,
    });

    store.save(task);

    return task;
  };

  const parent = (
    name: string,
    args: Record<string, unknown>,
    request?: ToolRequest,
  ) => callTool(c, "alice", name, args, testHost, "parent", request);

  const user = (name: string, args: Record<string, unknown>) =>
    callTool(c, "alice", name, args, testHost, "user");

  const pending = async () =>
    (
      (await user("app_wait_for_updates", {
        view: { list: {}, pending: { conversation_id: "chat" } },
      })) as { view: { pending: { tasks: PendingTaskUpdates[] } } }
    ).view.pending.tasks;

  const ids = async () =>
    (await pending()).flatMap((t) => t.updates.map((u) => u.event_id));

  return { store, save, parent, user, pending, ids };
}

test("message reads clear the updates they return", async (context) => {
  const { store, save, parent, ids } = await setup(context);
  const t = save("one");
  const first = store.event(t, "agent.reply", { text: "First", turn: 1 });
  const second = store.event(t, "agent.reply", { text: "Second", turn: 2 });

  expect(await ids()).toEqual([second.id, first.id]);

  await parent("list_messages", {
    task_id: t.id,
    message_id: `reply_${first.id}`,
  });

  expect(await ids()).toEqual([second.id]);

  // A read after the newest update returns and clears nothing.
  await parent("list_messages", { task_id: t.id, after: second.id });
  expect(await ids()).toEqual([second.id]);

  await parent("list_messages", { task_id: t.id, after: first.id });
  expect(await ids()).toEqual([]);
  expect(store.readState(t.id)).toEqual({ unread: true, through: 0 });
});

test("pending updates cover replies, failures, budget stops and routed requests", async (context) => {
  const { store, save, user, pending } = await setup(context);
  const failed = save("failed");

  store.event(failed, "task.failed", {
    error: "Could not read the cost budget configuration",
  });

  store.event(failed, "task.failed", { error_code: "cost_budget_exhausted" });

  const question = {
    id: "q",
    tool: "AskUserQuestion",
    kind: "question" as const,
    input: { questions: [{ question: "Which parser?" }] },
  };

  const asking = save("asking", { status: "waiting", pending_input: question });
  store.event(asking, "agent.input_required", { request: question });

  const permission = (id: string) => ({
    id,
    tool: "Bash",
    kind: "permission" as const,
    presentation: { description: "Run the tests", approveLabel: "Run" },
    input: {},
  });

  const userDecides = save("user-decides", {
    status: "waiting",
    pending_input: permission("user-decides"),
  });

  store.event(userDecides, "agent.input_required", {
    request: permission("user-decides"),
  });

  const parentDecides = save("parent-decides", {
    status: "waiting",
    provider_options: { fixture: { approval_decider: "parent_agent" } },
    pending_input: permission("parent-decides"),
  });

  store.event(parentDecides, "agent.input_required", {
    request: permission("parent-decides"),
  });

  // An answered request, an interrupted turn and another conversation don't count.
  const answered = save("answered", {
    pending_input: { ...question, id: "answered" },
  });

  store.event(answered, "agent.input_required", {
    request: { ...question, id: "answered" },
  });

  save("answered");
  store.event(answered, "task.interrupted", {});

  store.event(save("elsewhere", { conversation_id: "other" }), "agent.reply", {
    text: "Elsewhere",
    turn: 1,
  });

  // Archived and deleted tasks leave the list.
  const archived = save("archived");
  store.event(archived, "agent.reply", { text: "Archived", turn: 1 });

  await user("set_tasks_archived", {
    task_ids: [archived.id],
    archived: true,
  });

  const deleted = save("deleted");
  store.event(deleted, "agent.reply", { text: "Deleted", turn: 1 });
  store.delete(deleted.id, "alice");

  expect(
    (await pending()).map((t) => [
      t.task_id,
      t.updates.map((u) => [u.kind, u.text]),
    ]),
  ).toEqual([
    ["parent-decides", [["request", "Run the tests"]]],
    ["asking", [["request", "Which parser?"]]],
    [
      "failed",
      [
        ["budget", "Cost limit reached."],
        ["failed", "Could not read the cost budget configuration"],
      ],
    ],
  ]);
});

test("the user clears only the chosen updates of the owner", async (context) => {
  const { store, save, user, ids } = await setup(context);
  const t = save("one");
  const first = store.event(t, "agent.reply", { text: "First", turn: 1 });
  const second = store.event(t, "agent.reply", { text: "Second", turn: 2 });
  const theirs = save("theirs", { owner: "bob" });

  const foreign = store.event(theirs, "agent.reply", {
    text: "Bob's",
    turn: 1,
  });

  await user("app_mark_updates_seen", { event_ids: [first.id, foreign.id] });

  expect(await ids()).toEqual([second.id]);

  expect(
    store.database.client
      .prepare("SELECT event_id FROM task_pending_updates ORDER BY event_id")
      .all(),
  ).toEqual([{ event_id: second.id }, { event_id: foreign.id }]);
});

test("the attention summary lists a chat's waits and unread news, and marks nothing read", async (context) => {
  const { store, save, parent, ids } = await setup(context);

  const reply = (task: Task, wrap_up?: WrapUp) =>
    store.event(task, "agent.reply", { text: "Reply", turn: 1, wrap_up });

  const blocked: WrapUp = {
    recap: "Asked",
    ask: "Which?",
    actions: [{ label: "First" }],
    blocked: true,
  };

  // The user has read this one, and only the agent hasn't.
  const read = save("read-by-user");
  reply(read);
  markRead(store, read);

  // A new turn moved past this ask.
  reply(save("answered", { status: "running", turn: 2 }), blocked);

  // A restored task can be done and read with its queue still paused.
  save("restored", {
    queue_paused: true,
    queue: [{ id: "next", message: "Next", from: "user", delivery: "queue" }],
  });

  // Stopped before the worker got the message, which only a retry sends.
  const unsent = save("unsent", { status: "interrupted", retry_pending: true });
  markRead(store, unsent);

  save("failed", { status: "failed", error: "Crashed" });

  // Reading an ask doesn't answer it.
  const asked = save("asked");
  reply(asked, blocked);
  markRead(store, asked);

  save("permission", {
    status: "waiting",
    pending_input: { id: "ask", kind: "permission", tool: "Tool", input: {} },
  });

  save("elsewhere", { status: "failed", conversation_id: "other" });

  const summary = (scope?: string) =>
    parent(
      "list_tasks",
      { mode: "attention", scope },
      { conversation: "chat" },
    );

  const updates = await ids();
  const first = await summary();

  expect(first).toMatchObject({
    covers: expect.stringContaining("Only this chat"),
    total: 6,
    nothing_new: [{ id: "read-by-user", status: "completed" }],
    tasks: [
      {
        id: "permission",
        attention: { next_step: "The user answers it in the panel." },
      },
      { id: "asked", attention: { kind: "blocked", reason: "Which?" } },
      { id: "failed", attention: { kind: "failed", reason: "Crashed" } },
      { id: "unsent", attention: { kind: "paused" } },
      { id: "restored", attention: { reason: "Paused with 1 queued." } },
      { id: "answered", attention: { kind: "update", reason: "Asked" } },
    ],
  });

  expect(await summary()).toEqual(first);
  expect(await ids()).toEqual(updates);

  expect(await summary("all")).toMatchObject({ total: 7 });
});

test("a chat wait returns each task's change once and ignores progress", async (context) => {
  const { store, save, parent } = await setup(context);
  let marker: string | undefined;

  /** What a wait returns when `change` happens while it is held. */
  const next = async (change?: () => void | Promise<void>) => {
    const wait = parent(
      "wait_for_tasks",
      { marker },
      { conversation: "chat" },
    ) as ReturnType<typeof waitForTasks>;

    await change?.();
    const result = await wait;
    marker = result.marker;

    return result.changed;
  };

  const end = (id: string, status: "completed" | "interrupted" | "failed") =>
    store.event(save(id, { status }), `task.${status}`);

  const replying = save("replying", { status: "running" });
  const asking = save("asking", { status: "running" });
  const limited = save("limited", { status: "running" });

  // A reply doesn't finish a task that is still running.
  store.event(replying, "agent.reply", { text: "Done", turn: 1 });

  const finished = await next(async () => {
    store.event(asking, "agent.message", { role: "assistant", text: "Hm" });

    store.event(
      save("foreign", { conversation_id: "other" }),
      "task.completed",
    );

    // A wait that either of these ended would return nothing.
    await setImmediate();
    end("replying", "completed");
  });

  expect(finished).toMatchObject([
    { id: "replying", kind: "finished", reason: "Done" },
  ]);

  const request = {
    id: "ask",
    kind: "permission" as const,
    tool: "Tool",
    input: {},
  };

  const asked = await next(() => {
    save("asking", { status: "waiting", pending_input: request });
    store.event(asking, "agent.input_required", { request });
  });

  expect(asked).toMatchObject([
    { id: "asking", next_step: "The user answers it in the panel." },
  ]);

  const paused = await next(() => {
    store.eventOpaque(limited, "claude.activity", {
      activity: {
        liveStatus: true,
        statusTitle: RATE_LIMIT_WAIT,
        statusState: "info",
        resetsAt: 1_800_000_000,
      },
    });
  });

  expect(paused).toMatchObject([
    { id: "limited", resets_at: "2027-01-15T08:00:00.000Z" },
  ]);

  // Changes between waits. The stop counts over the earlier reply.
  end("replying", "interrupted");

  save("reviewed", {
    status: "waiting",
    project_review: {
      id: "review",
      group: "group",
      source: "/repo",
      kind: "allow",
      provider: "fixture",
      repository: "/repo",
    },
  });

  const kinds = (changed: Awaited<ReturnType<typeof next>>) =>
    Object.fromEntries(changed.map(({ id, kind }) => [id, kind]));

  const missed = { replying: "stopped", reviewed: "project_review" };
  expect(kinds(await next())).toEqual(missed);

  const failed = await next(() => {
    end("limited", "failed");
  });

  expect(kinds(failed)).toEqual({ limited: "failed" });

  // Without the marker, the parent gets what it hasn't read and what's stuck.
  marker = undefined;

  expect(kinds(await next())).toEqual({
    ...missed,
    asking: "permission",
    limited: "failed",
  });
});
