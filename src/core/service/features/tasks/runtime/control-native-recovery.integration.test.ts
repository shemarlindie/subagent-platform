import assert from "node:assert/strict";

import { expect, test, vi } from "vitest";

import { testHost } from "../../../../../../tests/support/helpers.ts";
import { reportedSpeed } from "../../../../shared/providers/speed.ts";
import { callTool } from "../../../platform/server/tools.ts";
import type { ProviderProjectSettings } from "../../providers/project-settings.ts";
import { RunError } from "../../providers/run-error.ts";
import type { RunContext } from "../../providers/types.ts";
import { readMessages } from "../conversation/message-poll.ts";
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

async function completedTask() {
  const worker = new RetainedWorker();
  const harness = await setup(worker, 1);
  const { c, store, repo } = harness;
  const task = await c.start("alice", input(repo), testHost);
  await until(() => store.get(task.id, "alice").status === "completed");

  return { ...harness, task, worker };
}

test("a receipt found at turn end preserves the order of later steers", async () => {
  const worker = new RetainedWorker();

  const ready = Promise.withResolvers<void>();
  const receipt = Promise.withResolvers<string>();

  vi.spyOn(worker, "run").mockImplementationOnce(async (ctx) => {
    const { execution } = ctx;
    assert.ok(execution);

    ctx.acceptSteers((steer) => {
      execution.submitting(steer.id);

      return true;
    });

    ready.resolve();
    const id = await receipt.promise;
    execution.closeSteers();
    ctx.steerTaken(id);

    return { reply: "Done" };
  });

  const { c, repo, store } = await setup(worker);
  const task = await c.start("alice", input(repo), testHost);
  await ready.promise;
  const first = await c.send("alice", task.id, "first", "user");
  await c.send("alice", task.id, "second", "user");
  await c.send("alice", task.id, "third", "user");
  receipt.resolve(first.message_id);
  await until(() => store.get(task.id, "alice").status === "completed");

  assert.deepEqual(
    store.messages.delivered(task.id).map((message) => message.message),
    ["first", "second", "third"],
  );
});

test("a taken steer lets the next one submit in the same turn", async () => {
  const worker = new RetainedWorker();

  const submitted: string[] = [];
  const ready = Promise.withResolvers<void>();
  const taken = Promise.withResolvers<string>();
  const finish = Promise.withResolvers<void>();

  vi.spyOn(worker, "run").mockImplementationOnce(async (ctx) => {
    const { execution } = ctx;
    assert.ok(execution);

    ctx.acceptSteers((steer) => {
      if (execution.submitting(steer.id)) submitted.push(steer.id);

      return true;
    });

    ready.resolve();
    ctx.steerTaken(await taken.promise);
    await finish.promise;

    return { reply: "Done" };
  });

  const { c, repo } = await setup(worker);
  const task = await c.start("alice", input(repo), testHost);
  await ready.promise;
  const first = await c.send("alice", task.id, "first", "user");
  const second = await c.send("alice", task.id, "second", "user");
  assert.deepEqual(submitted, [first.message_id]);
  taken.resolve(first.message_id);

  try {
    await until(() => submitted.length === 2);
  } finally {
    finish.resolve();
  }

  assert.deepEqual(submitted, [first.message_id, second.message_id]);
});

test.each([true, false])(
  "uncertain steer choice survives restart (resend %s)",
  async (resend) => {
    const worker = new RetainedWorker();
    const gate = Promise.withResolvers<void>();
    const submissions: (string | undefined)[] = [];
    const attempts: string[] = [];

    const run = vi
      .spyOn(worker, "run")
      .mockImplementation(async (ctx, prompt) => {
        const { execution } = ctx;
        assert.ok(execution);
        submissions.push(execution.submissionId);

        if (ctx.task.turn === 1) {
          ctx.acceptSteers((steer) => {
            if (execution.submitting(steer.id)) attempts.push(steer.id);

            return true;
          });

          ctx.signal.addEventListener("abort", () => gate.resolve(), {
            once: true,
          });

          await gate.promise;
        }

        return { reply: prompt };
      });

    const { c, store, repo, db } = await setup(worker, 1);
    const task = await c.start("alice", input(repo), testHost);
    await until(() => run.mock.calls.length === 1);

    const first = await c.send("alice", task.id, "first", "parent", {
      request_id: "first",
    });

    const again = await c.send("alice", task.id, "first", "parent", {
      request_id: "first",
    });

    assert.equal(first.message_id, again.message_id);
    assert.deepEqual(attempts, [first.message_id]);

    assert.equal(
      store.get(task.id, "alice").pending_steers[0]?.submission,
      "attempted",
    );

    await c.send("alice", task.id, "later", "user", { delivery: "interrupt" });

    assert.deepEqual(
      store.get(task.id, "alice").queue.map((m) => [m.message, m.submission]),
      [
        ["first", "uncertain"],
        ["later", undefined],
      ],
    );

    await c.close();

    const resumed = new Control(new Store(db), c.workspaces, c.providers, 1);

    try {
      await resumed.recover();
      assert.equal(run.mock.calls.length, 1);
      assert.throws(() => resumed.resumeQueue("alice", task.id), /Resolve/);

      assert.throws(
        () => resumed.removeQueued("alice", task.id, [first.message_id]),
        /Resolve/,
      );

      const message_id = first.message_id;

      const call = (name: string, args: Record<string, unknown>) =>
        callTool(
          resumed,
          "alice",
          name,
          { task_id: task.id, ...args },
          testHost,
          "parent",
        );

      // An ordinary message waits behind the hold and learns what it is.
      expect(await call("send_message", { message: "last" })).toMatchObject({
        state: "queued",
        attention: { held_message: { message_id, message: "first" } },
      });

      assert.equal(run.mock.calls.length, 1);

      // The first decision stands, so a second can't deliver the message again.
      for (const choice of [resend, !resend]) {
        expect(
          await call("resolve_steer_delivery", { message_id, resend: choice }),
        ).toMatchObject({ resent: resend });
      }

      await until(
        () => resumed.store.get(task.id, "alice").status === "completed",
      );

      if (resend) {
        assert.ok(submissions[1]);
        assert.notEqual(submissions[1], first.message_id);
      }

      assert.deepEqual(
        resumed.store.messages.delivered(task.id).map((m) => m.message),
        resend ? ["first", "later", "last"] : ["later", "last"],
      );
    } finally {
      await resumed.close();
    }
  },
);

test.each([
  ["setup", "ordinary"],
  ["validation", "ordinary"],
  ["resume", "ordinary"],
  ["resume", "/compact"],
])(
  "a transient %s failure holds %s until explicit retry",
  async (stage, message) => {
    const { c, store, task, worker } = await completedTask();
    const session = store.get(task.id, "alice").session_id;

    const busy = new RunError("session_busy", "Close the other client.");

    if (stage === "setup") {
      vi.spyOn(c.visuals, "prepare").mockImplementationOnce(() => {
        throw new Error("Cannot create staging folder");
      });
    } else if (stage === "validation") {
      vi.spyOn(worker.taskPolicy, "validateSession").mockRejectedValueOnce(
        busy,
      );
    } else {
      vi.spyOn(worker, "run").mockImplementationOnce(async (ctx) => {
        ctx.promptSent();
        ctx.promptHeld();
        throw busy;
      });
    }

    await c.send("alice", task.id, message, "user");
    await until(() => store.get(task.id, "alice").status === "failed");

    assert.deepEqual(
      store.messages.unsent(task.id).map((m) => m.message),
      [message],
    );

    assert.equal(store.get(task.id, "alice").session_id, session);
    assert.ok(store.get(task.id, "alice").retry_pending);
    await c.send("alice", task.id, "later", "parent");
    assert.equal(store.get(task.id, "alice").queue[0]?.message, "later");
    c.resumeQueue("alice", task.id);
    await until(() => store.get(task.id, "alice").status === "completed");

    assert.deepEqual(
      store.messages.delivered(task.id).map((m) => m.message),
      [message, "later"],
    );
  },
);

test("rejected input waits for the next follow-up, and a command gets its own turn", async () => {
  const { c, store, task, worker } = await completedTask();

  const run = vi.spyOn(worker, "run").mockImplementationOnce(async (ctx) => {
    ctx.promptSent();
    throw new RunError("start_rejected", "Invalid start.");
  });

  await c.send("alice", task.id, "Earlier input", "user");
  await until(() => store.get(task.id, "alice").status === "failed");
  const sent = await c.send("alice", task.id, "/compact", "parent");
  assert.equal(sent.state, "queued");
  await until(() => run.mock.calls.length === 3 && c.idle());
  assert.ok(run.mock.calls[1]?.[1].endsWith("Earlier input"));
  assert.equal(run.mock.calls[2]?.[0].command, "compact");
  assert.equal(run.mock.calls[2]?.[1], "/compact");

  assert.equal(
    eventData(store, task.id, "task.instruction").filter(
      (event) => event.message_id === sent.message_id,
    ).length,
    1,
  );
});

test("a command rejected at dispatch stays out of the next turn", async () => {
  const worker = new RetainedWorker();

  const { c, store, repo } = await setup(worker);
  const run = vi.spyOn(worker, "run");

  const task = await c.start(
    "alice",
    input(repo, "/compact is the subject of this task"),
    testHost,
  );

  await until(() => store.get(task.id, "alice").status === "completed");

  assert.deepEqual(
    run.mock.calls.map(([ctx]) => ctx.command),
    [undefined],
  );

  run.mockImplementationOnce(async (ctx) => {
    assert.equal(ctx.command, "compact");
    throw new RunError("start_rejected", "Native command unavailable.");
  });

  await c.send("alice", task.id, "/compact", "parent");

  await until(
    () => store.get(task.id, "alice").error_code === "command_rejected",
  );

  await c.send("alice", task.id, "Continue normally", "user");
  await until(() => store.get(task.id, "alice").status === "completed");
  const last = run.mock.calls.at(-1);
  assert.ok(last);
  const [ctx, prompt] = last;
  assert.equal(ctx.command, undefined);
  assert.ok(prompt.endsWith("Continue normally"));
  assert.ok(!prompt.includes("/compact"));
});

test.each(["ordinary", "/compact"])(
  "confirmed missing native history handles %s",
  async (message) => {
    const { c, store, task, worker } = await completedTask();

    const run = vi.spyOn(worker, "run").mockImplementationOnce(async (ctx) => {
      ctx.promptHeld();
      throw new RunError("session_missing");
    });

    await c.send("alice", task.id, message, "user");

    if (message === "/compact") {
      await until(() => store.get(task.id, "alice").status === "failed");

      assert.equal(
        store.get(task.id, "alice").error_code,
        "command_needs_session",
      );

      await c.send("alice", task.id, "Go on", "user");
      await until(() => store.get(task.id, "alice").status === "completed");
      assert.equal(run.mock.calls.length, 2);
      assert.ok(!run.mock.calls[1]?.[1].endsWith("/compact\n\nGo on"));
    } else {
      await until(() => store.get(task.id, "alice").status === "completed");
      assert.match(run.mock.calls[1]?.[1] ?? "", /continues in a new session/);
      assert.ok(run.mock.calls[1]?.[1].endsWith(message));

      assert.deepEqual(eventData(store, task.id, "task.session_started"), [
        { reason: "session_unavailable" },
      ]);
    }
  },
);

function projectWorker(settings = () => true) {
  return Object.assign(new RetainedWorker(), {
    projectSettings: {
      async inspect({ repository }) {
        return { source: repository, settings: settings(), servers: false };
      },
      apply() {},
      clear() {},
    } satisfies ProviderProjectSettings,
  });
}

test("a failed launch check keeps input held after a missing session", async () => {
  const worker = projectWorker();
  const { c, store, repo } = await setup(worker);
  const { id } = await c.start("alice", input(repo), testHost);
  await until(() => c.idle());

  vi.spyOn(worker, "run").mockImplementationOnce(async (ctx) => {
    ctx.promptHeld();

    vi.spyOn(worker.projectSettings, "inspect").mockRejectedValueOnce(
      new Error("Unavailable"),
    );

    throw new RunError("session_missing");
  });

  await c.send("alice", id, "Still waiting", "user");
  await until(() => c.idle());
  assert.equal(store.get(id, "alice").status, "failed");

  assert.deepEqual(
    store.messages.unsent(id).map((m) => m.message),
    ["Still waiting"],
  );
});

test("a published root retains its slot and hands off the queued message exactly once", async () => {
  const worker = new RetainedWorker();

  const ready = Promise.withResolvers<void>();
  const followUp = Promise.withResolvers<void>();

  const run = vi.spyOn(worker, "run").mockImplementationOnce(async (ctx) => {
    const execution = ctx.execution;
    assert.ok(execution);
    ctx.editUnrecorded("first.txt", "tool");
    execution.publishRoot({ reply: "first" }, Date.now());
    ready.resolve();
    await followUp.promise;
    assert.equal(ctx.task.queue[0]?.message, "continue");
    assert.equal(ctx.task.speed, undefined);
    ctx.sessionOption("speed", { speed: "standard" });
    const next = await execution.nextRoot();
    assert.ok(next);
    assert.equal(ctx.task.speed, "fast");
    assert.equal(reportedSpeed(ctx.task), undefined);
    assert.equal(ctx.task.turn, 2);
    assert.ok(next.submission.text.endsWith("continue"));
    ctx.editUnrecorded("second.txt", "tool");
    execution.publishRoot({ reply: "second" }, Date.now());
    assert.equal((await execution.nextRoot())?.submission.text, "later");
    throw new RunError("execution_lost");
  });

  const { c, repo, store } = await setup(worker, 1);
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

  const { messages } = readMessages(store, c.visuals, "alice", root.id, 0);

  assert.deepEqual(
    messages
      .filter((m) => m.kind === "reply")
      .map((m) => [m.turn, m.changes?.files.map((file) => file.path)]),
    [
      [1, ["first.txt"]],
      [2, ["second.txt"]],
    ],
  );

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

test.each(["project settings change", "inspection fails"])(
  "a retained handoff leaves the message queued after %s",
  async (reason) => {
    const started = Promise.withResolvers<RunContext>();
    const finish = Promise.withResolvers<void>();
    let settings = true;

    const worker = projectWorker(() => settings);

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
      const ctx = await started.promise;
      await c.send("alice", task.id, "continue", "user");
      assert.ok(ctx.execution);

      if (reason === "project settings change") {
        settings = false;
      } else {
        vi.spyOn(worker.projectSettings, "inspect").mockRejectedValueOnce(
          new Error("Worker unavailable"),
        );
      }

      assert.equal(await ctx.execution.nextRoot(), undefined);

      const saved = store.get(task.id, "alice");
      assert.equal(saved.turn, 1);

      assert.deepEqual(
        saved.queue.map((m) => m.message),
        ["continue"],
      );

      if (reason === "inspection fails") {
        vi.setSystemTime(Date.now() + 5000);
        assert.ok(await ctx.execution.nextRoot());
      }
    } finally {
      vi.useRealTimers();
      finish.resolve();
      await c.close();
    }
  },
);

test.each(["running", "published", "published with a paused queue"])(
  "a restart ends a %s turn at once",
  async (state) => {
    const { c, store, task, worker } = await completedTask();
    const run = vi.spyOn(worker, "run");
    const started = Date.now() - 5000;
    const before = store.get(task.id, "alice");
    const paused = state === "published with a paused queue";

    // The service stopped during a turn, and its worker exited with it.
    store.save({
      ...before,
      status: "running",
      turn: 2,
      run_started_at: new Date(started).toISOString(),
      ...(state !== "running" && {
        root_finished_at: new Date(started + 2000).toISOString(),
      }),
      runtime_ms: 59_000,
      queue_paused: paused,
      queue: [
        { id: "later", message: "later", from: "parent", delivery: "queue" },
      ],
    });

    await c.recover();
    const recovered = store.get(task.id, "alice");
    assert.equal(recovered.root_finished_at, undefined);

    if (state !== "running") {
      assert.equal(recovered.runtime_ms, 61_000);
    }

    if (paused) {
      assert.equal(recovered.status, "completed");
      assert.equal(recovered.queue_paused, true);
      assert.equal(run.mock.calls.length, 0);

      return;
    }

    if (state === "published") {
      // The completed turn's queue goes on.
      await until(() => run.mock.calls.length === 1);
      await until(() => store.get(task.id, "alice").status === "completed");
      assert.equal(store.messages.delivered(task.id).at(-1)?.message, "later");

      return;
    }

    const saved = store.get(task.id, "alice");
    assert.equal(saved.status, "interrupted");
    assert.equal(saved.error, "Service restarted; send a message to continue.");
    assert.equal(saved.queue_paused, true);

    assert.deepEqual(
      saved.queue.map((m) => m.message),
      ["later"],
    );

    assert.equal(run.mock.calls.length, 0);
  },
);
