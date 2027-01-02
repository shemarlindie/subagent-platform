import assert from "node:assert/strict";

import { expect, onTestFinished, test, vi } from "vitest";

import { testHost } from "../../../../../../tests/support/helpers.ts";
import { callTool } from "../../../platform/server/tools.ts";
import type { ProviderProjectSettings } from "../../providers/project-settings.ts";
import { ExecutionLost, RunError } from "../../providers/run-error.ts";
import type { RunContext } from "../../providers/types.ts";
import { Store } from "../storage/store.ts";
import {
  eventData,
  input,
  setup,
  TestProvider,
  until,
} from "./control-test-harness.ts";
import { Control } from "./control.ts";

class RetainedWorker extends TestProvider {
  readonly retainsExecution = true;
}

const aborted = ({ signal }: RunContext) =>
  new Promise((resolve) =>
    signal.addEventListener("abort", resolve, { once: true }),
  );

async function completedTask() {
  const worker = new RetainedWorker();
  const harness = await setup(worker, 1);
  const { c, store, repo } = harness;
  const task = await c.start("alice", input(repo), testHost);
  await until(() => store.get(task.id, "alice").status === "completed");

  return { ...harness, task, worker };
}

test("steers go to the worker one at a time and keep their order when the turn ends", async () => {
  const worker = new RetainedWorker();
  const submitted: string[] = [];
  const ready = Promise.withResolvers<RunContext>();
  const finish = Promise.withResolvers<void>();

  vi.spyOn(worker, "run").mockImplementationOnce(async (ctx) => {
    ctx.acceptSteers((steer) => {
      if (ctx.execution?.submitting(steer.id)) submitted.push(steer.id);

      return true;
    });

    ready.resolve(ctx);
    await finish.promise;

    return { reply: "Done" };
  });

  const { c, repo, store } = await setup(worker);
  onTestFinished(() => finish.resolve());
  const task = await c.start("alice", input(repo), testHost);
  const ctx = await ready.promise;
  const first = await c.send("alice", task.id, "first", "user");
  const second = await c.send("alice", task.id, "second", "user");
  await c.send("alice", task.id, "third", "user");
  assert.deepEqual(submitted, [first.message_id]);
  ctx.steerTaken(first.message_id);
  await until(() => submitted.length === 2);

  // The receipt for the second arrives as the turn ends, so the third waits.
  ctx.execution?.closeSteers();
  ctx.steerTaken(second.message_id);
  finish.resolve();
  await until(() => store.get(task.id, "alice").status === "completed");
  assert.deepEqual(submitted, [first.message_id, second.message_id]);

  assert.deepEqual(
    store.messages.delivered(task.id).map((message) => message.message),
    ["first", "second", "third"],
  );
});

test.each([true, false])(
  "uncertain steer choice survives restart (resend %s)",
  async (resend) => {
    const worker = new RetainedWorker();
    const submissions: (string | undefined)[] = [];

    const run = vi
      .spyOn(worker, "run")
      .mockImplementation(async (ctx, prompt) => {
        submissions.push(ctx.execution?.submissionId);

        if (ctx.task.turn === 1) {
          ctx.acceptSteers(
            (steer) => ctx.execution?.submitting(steer.id) ?? false,
          );

          await aborted(ctx);
        }

        return { reply: prompt };
      });

    const { c, store, repo, db } = await setup(worker, 1);
    const { id } = await c.start("alice", input(repo), testHost);
    await until(() => run.mock.calls.length === 1);
    const { message_id } = await c.send("alice", id, "first", "parent");
    const [steer] = store.get(id, "alice").pending_steers;
    assert.equal(steer?.submission, "attempted");
    await c.send("alice", id, "later", "user", { delivery: "interrupt" });
    await c.close();

    const resumed = new Control(new Store(db), c.workspaces, c.providers, 1);

    const call = (name: string, args: Record<string, unknown>) =>
      callTool(
        resumed,
        "alice",
        name,
        { task_id: id, ...args },
        testHost,
        name.startsWith("app_") ? "user" : "parent",
      );

    try {
      await resumed.recover();

      await assert.rejects(
        call("resume_queue", {}),
        /may already have received a held message/,
      );

      await assert.rejects(
        call("remove_queued_messages", { message_ids: [message_id] }),
        /may already have received a held message/,
      );

      // An ordinary message waits behind the hold and learns what it is.
      expect(await call("send_message", { message: "last" })).toMatchObject({
        state: "queued",
        attention: { held_message: { message_id, message: "first" } },
      });

      assert.equal(run.mock.calls.length, 1);
      await call("app_resolve_steer_delivery", { message_id, resend });

      // A late choice, such as one from another panel, can't deliver it twice.
      await assert.rejects(
        call("app_resolve_steer_delivery", { message_id, resend: true }),
        /no longer awaiting/,
      );

      await until(() => resumed.store.get(id, "alice").status === "completed");

      if (resend) {
        assert.ok(submissions[1]);
        assert.notEqual(submissions[1], message_id);
      }

      assert.deepEqual(
        resumed.store.messages.delivered(id).map((m) => m.message),
        resend ? ["first", "later", "last"] : ["later", "last"],
      );
    } finally {
      await resumed.close();
    }
  },
);

test("a crash holds the queue and keeps the worktree until an explicit retry", async () => {
  const worker = Object.assign(new RetainedWorker(), {
    setSessionArchived: vi.fn(),
  });

  vi.spyOn(worker, "run").mockImplementationOnce(async (ctx) => {
    ctx.session("native", "saved");
    await aborted(ctx);
    throw new ExecutionLost("Process exited");
  });

  const { c, repo, store } = await setup(worker);
  const { id } = await c.start("alice", input(repo), testHost);
  await until(() => !!store.get(id, "alice").session_id);
  await c.send("alice", id, "waiting", "user", { delivery: "interrupt" });
  await until(() => !c.active.has(id));
  const failed = store.get(id, "alice");
  assert.equal(failed.error_code, "execution_lost");

  assert.deepEqual(
    failed.queue.map((m) => m.message),
    ["waiting"],
  );

  // A command may still be running in the worktree.
  const archive = await c.archives.set("alice", [id], true, true);
  assert.deepEqual(archive.task_ids, [id]);
  assert.deepEqual(archive.cleanup?.worktrees, []);
  assert.equal(worker.setSessionArchived.mock.calls.length, 0);
  const preview = await c.taskDeletionPreview("alice", [id], false);
  assert.equal(preview.tasks[0]?.worktree, failed.workspace);

  assert.match(
    preview.tasks[0]?.worktreeWarning ?? "",
    /A command may still be running/,
  );

  const sent = await c.send("alice", id, "last", "parent");
  assert.equal(sent.state, "queued");
  c.resumeQueue("alice", id);
  await until(() => store.get(id, "alice").status === "completed");

  assert.deepEqual(
    store.messages.delivered(id).map((m) => [m.message, m.turn]),
    [["last", 2]],
  );
});

test("a message the busy session refused waits for an explicit retry", async () => {
  const { c, store, task, worker } = await completedTask();

  vi.spyOn(worker.taskPolicy, "validateSession").mockRejectedValueOnce(
    new RunError("session_busy", "Close the other client."),
  );

  await c.send("alice", task.id, "first", "user");
  await until(() => store.get(task.id, "alice").status === "failed");
  await c.send("alice", task.id, "later", "parent");
  assert.equal(store.get(task.id, "alice").queue[0]?.message, "later");
  c.resumeQueue("alice", task.id);
  await until(() => store.get(task.id, "alice").status === "completed");

  assert.deepEqual(
    store.messages.delivered(task.id).map((m) => [m.message, m.turn]),
    [
      ["first", 3],
      ["later", 4],
    ],
  );
});

test("a rejected message waits for the next turn, and a rejected command doesn't", async () => {
  const { c, store, task, worker } = await completedTask();
  let rejected = false;

  const run = vi.spyOn(worker, "run").mockImplementation(async (ctx) => {
    if (!rejected || ctx.command) {
      rejected = true;
      throw new RunError("start_rejected", "Invalid start.");
    }

    return { reply: "Done" };
  });

  await c.send("alice", task.id, "Earlier input", "user");
  await until(() => store.get(task.id, "alice").status === "failed");
  await c.send("alice", task.id, "/compact", "parent");

  await until(
    () => store.get(task.id, "alice").error_code === "command_rejected",
  );

  await c.send("alice", task.id, "Go on", "user");
  await until(() => store.get(task.id, "alice").status === "completed");

  assert.deepEqual(
    run.mock.calls.map(([, prompt]) => prompt),
    ["Earlier input", "Earlier input", "/compact", "Go on"],
  );
});

test("a missing native session restarts with the message, but not with a command or an unchecked project", async () => {
  const { c, store, task, worker } = await completedTask();
  const run = vi.spyOn(worker, "run");

  const loseSession = () =>
    run.mockImplementationOnce(async (ctx) => {
      ctx.promptHeld();
      throw new RunError("session_missing");
    });

  loseSession();
  await c.send("alice", task.id, "Check the lexer", "user");
  await until(() => store.get(task.id, "alice").status === "completed");
  const restarted = run.mock.calls[1]?.[1] ?? "";
  assert.match(restarted, /continues in a new session/);
  assert.ok(restarted.endsWith("Check the lexer"));

  loseSession();
  await c.send("alice", task.id, "/compact", "user");

  await until(
    () => store.get(task.id, "alice").error_code === "command_needs_session",
  );

  await c.send("alice", task.id, "Go on", "user");
  await until(() => store.get(task.id, "alice").status === "completed");
  assert.equal(run.mock.calls.length, 4);
  assert.ok(!run.mock.calls[3]?.[1].endsWith("/compact\n\nGo on"));

  run.mockImplementationOnce(async (ctx) => {
    ctx.promptHeld();

    Object.assign(worker, {
      projectSettings: {
        inspect: () => Promise.reject(new Error("Unavailable")),
      },
    });

    throw new RunError("session_missing");
  });

  await c.send("alice", task.id, "Still waiting", "user");
  await until(() => store.get(task.id, "alice").status === "failed");
  assert.equal(store.messages.unsent(task.id)[0]?.message, "Still waiting");
});

test("a published root retains its slot and hands off the queued message exactly once", async () => {
  const worker = new RetainedWorker();

  const ready = Promise.withResolvers<void>();
  const followUp = Promise.withResolvers<void>();

  const run = vi.spyOn(worker, "run").mockImplementationOnce(async (ctx) => {
    const execution = ctx.execution;
    assert.ok(execution);
    execution.publishRoot({ reply: "first" }, Date.now());
    ready.resolve();
    await followUp.promise;
    assert.equal(ctx.task.queue[0]?.message, "continue");
    const next = await execution.nextRoot();
    assert.ok(next);
    assert.equal(ctx.task.turn, 2);
    assert.equal(ctx.task.speed, "fast");
    assert.ok(next.submission.text.endsWith("continue"));
    execution.publishRoot({ reply: "second" }, Date.now());
    assert.equal((await execution.nextRoot())?.submission.text, "later");
    throw new RunError("execution_lost");
  });

  const { c, repo, store } = await setup(worker, 1);
  onTestFinished(() => followUp.resolve());
  const root = await c.start("alice", input(repo), testHost);
  await ready.promise;
  const other = await c.start("alice", input(repo), testHost);
  const later = await c.send("alice", root.id, "later", "user");
  const message = await c.send("alice", root.id, "continue", "user");
  const reordered = c.steerQueued("alice", root.id, message.message_id);
  assert.equal(reordered.queue[0]?.id, message.message_id);
  assert.deepEqual(reordered.pending_steers, []);
  assert.equal(message.state, "queued");
  assert.equal(store.get(other.id, "alice").status, "queued");
  await c.setSpeed("alice", root.id, "fast");
  followUp.resolve();
  await until(() => store.get(other.id, "alice").status === "completed");
  assert.equal(run.mock.calls.length, 2);
  assert.equal(store.get(root.id, "alice").error_code, "execution_lost");

  assert.deepEqual(
    eventData(store, root.id, "agent.reply").map((e) => e.text),
    ["first", "second"],
  );

  assert.deepEqual(
    eventData(store, root.id, "task.turn_ended").map((e) => e.turn),
    [1, 2, 3],
  );

  assert.deepEqual(
    store.messages.delivered(root.id).map((m) => m.id),
    [message.message_id, later.message_id],
  );
});

test("a retained handoff leaves the message queued while the project can't be checked or has changed", async () => {
  const started = Promise.withResolvers<RunContext>();
  const finish = Promise.withResolvers<void>();

  const inspect = vi.fn<ProviderProjectSettings["inspect"]>(
    async ({ repository }) => ({
      source: repository,
      settings: true,
      servers: false,
    }),
  );

  const worker = Object.assign(new RetainedWorker(), {
    projectSettings: { inspect, apply() {}, clear() {} },
  });

  worker.run = async (ctx) => {
    ctx.execution?.publishRoot({ reply: "first" }, Date.now());
    started.resolve(ctx);
    await finish.promise;

    return { reply: "done" };
  };

  const { c, repo, store } = await setup(worker);

  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const task = await c.start("alice", input(repo), testHost);
    const { execution } = await started.promise;
    assert.ok(execution);
    await c.send("alice", task.id, "continue", "user");

    inspect.mockClear();
    inspect.mockRejectedValueOnce(new Error("Worker unavailable"));
    assert.equal(await execution.nextRoot(), undefined);

    vi.setSystemTime(Date.now() + 5000);

    inspect.mockResolvedValue({
      source: repo,
      settings: false,
      servers: false,
    });

    assert.equal(await execution.nextRoot(), undefined);
    assert.equal(inspect.mock.calls.length, 2);

    assert.deepEqual(
      store.get(task.id, "alice").queue.map((m) => m.message),
      ["continue"],
    );
  } finally {
    vi.useRealTimers();
    finish.resolve();
    await c.close();
  }
});

test.each([false, true])(
  "a restart completes a turn that already replied, and its queue goes on unless paused (paused %s)",
  async (paused) => {
    const { c, store, task } = await completedTask();
    const started = Date.now() - 5000;

    // The service stopped while the finished turn's subagents still ran.
    store.save({
      ...store.get(task.id, "alice"),
      status: "running",
      turn: 2,
      run_started_at: new Date(started).toISOString(),
      root_finished_at: new Date(started + 2000).toISOString(),
      runtime_ms: 59_000,
      queue_paused: paused,
      queue: [
        { id: "later", message: "later", from: "parent", delivery: "queue" },
      ],
    });

    await c.recover();
    assert.equal(store.get(task.id, "alice").runtime_ms, 61_000);
    await until(() => store.get(task.id, "alice").status === "completed");

    const messages = paused
      ? store.get(task.id, "alice").queue
      : store.messages.delivered(task.id);

    assert.deepEqual(
      messages.map((m) => m.message),
      ["later"],
    );
  },
);
