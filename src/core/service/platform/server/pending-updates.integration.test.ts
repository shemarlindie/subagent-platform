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
import { Store } from "../../features/tasks/storage/store.ts";
import { Workspaces } from "../../features/workspaces/workspace.ts";
import { callTool } from "./tools.ts";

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
    signal?: AbortSignal,
  ) => callTool(c, "alice", name, args, testHost, "parent", { signal });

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

  await parent("get_message", {
    task_id: t.id,
    message_id: `reply_${first.id}`,
  });

  expect(await ids()).toEqual([second.id]);

  // A read after the newest update returns and clears nothing.
  await parent("list_messages", { task_id: t.id, after: second.id });
  expect(await ids()).toEqual([second.id]);

  await parent("list_messages", { task_id: t.id, after: first.id });
  expect(await ids()).toEqual([]);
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
    approval_mode: "parent_agent",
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
  store.markRead(read);

  // A new turn moved past this ask.
  reply(save("answered", { status: "running", turn: 2 }), blocked);

  // A restored task can be done and read with its queue still paused.
  save("restored", {
    queue_paused: true,
    queue: [{ id: "next", message: "Next", from: "user", delivery: "queue" }],
  });

  // Stopped before the worker got the message, which only a retry sends.
  const unsent = save("unsent", { status: "interrupted", retry_pending: true });
  store.markRead(unsent);

  save("failed", { status: "failed", error: "Crashed" });

  // Reading an ask doesn't answer it.
  const asked = save("asked");
  reply(asked, blocked);
  store.markRead(asked);

  save("permission", {
    status: "waiting",
    pending_input: { id: "ask", kind: "permission", tool: "Tool", input: {} },
  });

  save("elsewhere", { status: "failed", conversation_id: "other" });

  const summary = (conversation_id?: string | null) =>
    parent("list_tasks", { mode: "attention", conversation_id });

  const updates = await ids();
  const first = await summary("chat");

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

  expect(await summary("chat")).toEqual(first);
  expect(await ids()).toEqual(updates);

  expect(await summary(null)).toMatchObject({ total: 7 });

  // Without the chat's ID, the summary would cover every chat.
  await expect(summary()).rejects.toThrow("ID is unknown");
});

test("a chat wait returns each task's change once and ignores progress", async (context) => {
  const { store, save, parent, ids } = await setup(context);

  const wait = (marker?: string, signal?: AbortSignal) =>
    parent(
      "wait_for_tasks",
      { conversation_id: "chat", marker },
      signal,
    ) as ReturnType<typeof waitForTasks>;

  /** The result of a wait that is already held when `change` happens. */
  const held = async (marker: string, change: () => void) => {
    const result = wait(marker);
    change();

    return result;
  };

  const end = (task: Task, status: "completed" | "interrupted" | "failed") =>
    store.transaction(() => {
      task.status = status;
      store.save(task);

      if (status === "completed") {
        store.event(task, "agent.reply", { text: "Done", turn: 1 });
      }

      store.event(task, `task.${status}`);
    });

  const finishing = save("finishing", { status: "running" });
  const asking = save("asking", { status: "running" });
  const limited = save("limited", { status: "running" });
  const stopping = save("stopping", { status: "running" });

  let returned = false;
  const first = wait().finally(() => (returned = true));
  store.event(asking, "agent.message", { role: "assistant", text: "Hm" });
  end(save("foreign", { conversation_id: "other" }), "completed");
  // A reply alone doesn't finish a task that is still running.
  store.event(finishing, "agent.reply", { text: "Done", turn: 1 });

  await setImmediate();
  expect(returned).toBe(false);

  finishing.status = "completed";
  store.save(finishing);
  store.event(finishing, "task.completed");
  const finished = await first;

  expect(finished).toMatchObject({
    changed: [{ id: "finishing", kind: "finished", reason: "Done" }],
    running: 3,
  });

  // Waiting reads nothing for the parent.
  expect(await ids()).toHaveLength(1);

  const asked = await held(finished.marker, () =>
    store.transaction(() => {
      asking.status = "waiting";

      asking.pending_input = {
        id: "ask",
        kind: "permission",
        tool: "Tool",
        input: {},
      };

      store.save(asking);

      store.event(asking, "agent.input_required", {
        request: asking.pending_input,
      });
    }),
  );

  expect(asked.changed).toMatchObject([
    { id: "asking", next_step: "The user answers it in the panel." },
  ]);

  // The unanswered request doesn't end the next wait.
  const paused = await held(asked.marker, () =>
    store.eventOpaque(limited, "claude.activity", {
      activity: {
        liveStatus: true,
        statusTitle: RATE_LIMIT_WAIT,
        statusState: "info",
        resetsAt: 1_800_000_000,
      },
    }),
  );

  expect(paused.changed).toMatchObject([
    { id: "limited", resets_at: "2027-01-15T08:00:00.000Z" },
  ]);

  // A cancelled wait and a gap between waits lose nothing.
  const cancelled = new AbortController();
  const lost = wait(paused.marker, cancelled.signal);
  cancelled.abort();
  await expect(lost).rejects.toThrow();

  // The newest outcome counts.
  end(stopping, "completed");
  end(stopping, "interrupted");
  end(limited, "failed");

  // A project review has no event.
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

  const ended = await wait(paused.marker);

  expect(new Map(ended.changed.map(({ id, kind }) => [id, kind]))).toEqual(
    new Map([
      ["stopping", "stopped"],
      ["limited", "failed"],
      ["reviewed", "project_review"],
    ]),
  );

  // Nothing is new, so this one holds until the user answers and it finishes.
  const last = await held(ended.marker, () => {
    delete asking.pending_input;
    end(asking, "completed");
  });

  expect(last.changed).toMatchObject([{ id: "asking", kind: "finished" }]);

  const second = store.event(finishing, "agent.reply", {
    text: "More",
    turn: 2,
  });

  await parent("get_message", {
    task_id: finishing.id,
    message_id: `reply_${second.id}`,
  });

  // Without the marker, the parent gets its unread replies and what's stuck.
  const restarted = await wait();

  expect(new Map(restarted.changed.map(({ id, kind }) => [id, kind]))).toEqual(
    new Map([
      ["asking", "finished"],
      ["finishing", "finished"],
      ["limited", "failed"],
      ["reviewed", "project_review"],
      ["stopping", "stopped"],
    ]),
  );
});
