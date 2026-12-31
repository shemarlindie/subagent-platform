import assert from "node:assert/strict";

import { test, vi } from "vitest";

import { testHost } from "../../../../../../tests/support/helpers.ts";
import { ExecutionLost } from "../../providers/run-error.ts";
import type { RunContext } from "../../providers/types.ts";
import { Store } from "../storage/store.ts";
import {
  archiveTasks,
  cleanLater,
  eventData,
  input,
  setup,
  TestProvider,
  until,
} from "./control-test-harness.ts";
import { Control } from "./control.ts";

test.each(["empty", "interrupt and send"])(
  "a crashed execution survives restart with a hold for %s",
  async (mode) => {
    const worker = Object.assign(new TestProvider(), {
      retainsExecution: true as const,
      setSessionArchived: vi.fn(),
    });

    worker.taskPolicy.validateSession = async () => {};
    const run = vi.spyOn(worker, "run").mockResolvedValue({ reply: "done" });
    const started = Promise.withResolvers<void>();
    const crash = Promise.withResolvers<void>();

    run.mockImplementationOnce(async (ctx: RunContext) => {
      ctx.session("native", "saved");

      ctx.signal.addEventListener("abort", () => crash.resolve(), {
        once: true,
      });

      started.resolve();
      await crash.promise;

      if (mode === "empty") {
        ctx.execution?.publishRoot(
          { reply: "Verified terminal reply" },
          Date.now(),
        );
      }

      throw new ExecutionLost("Process exited");
    });

    const { c, repo, store, db } = await setup(worker);

    const t = await c.start(
      "alice",
      {
        ...input(repo),
        workspace_strategy: mode === "empty" ? "worktree" : "current_repo",
      },
      testHost,
    );

    await started.promise;

    if (mode === "empty") {
      crash.resolve();
    } else {
      await c.send("alice", t.id, "waiting", "user", { delivery: "interrupt" });
    }

    await until(() => !c.active.has(t.id));
    const failed = store.get(t.id, "alice");
    assert.equal(failed.status, "failed");

    assert.deepEqual(
      eventData(store, t.id, "agent.reply").map((e) => e.text),
      mode === "empty" ? ["Verified terminal reply"] : [],
    );

    assert.equal(failed.error_code, "execution_lost");
    assert.match(failed.error ?? "", /A command may still be running/);
    assert.equal(failed.queue_paused, true);
    assert.ok(failed.retry_pending);
    assert.equal(failed.queue.length, mode === "empty" ? 0 : 1);
    assert.equal(eventData(store, t.id, "task.turn_ended").length, 1);
    await c.close();
    const resumed = new Control(new Store(db), c.workspaces, c.providers);

    try {
      await resumed.recover();

      if (mode === "empty") {
        const archive = await archiveTasks(resumed, [t.id]);
        assert.deepEqual(archive.task_ids, [t.id]);
        await cleanLater(resumed);
        assert.equal(worker.setSessionArchived.mock.calls.length, 0);

        for (const project of [undefined, failed.repository]) {
          const preview = await resumed.taskDeletionPreview(
            "alice",
            [t.id],
            false,
            project,
          );

          assert.equal(preview.tasks[0]?.worktree, failed.workspace);
          assert.equal(preview.tasks[0]?.worktreeWarning, failed.error);
        }
      }

      if (mode !== "empty") {
        await resumed.send("alice", t.id, "last", "parent");
      }

      assert.equal(run.mock.calls.length, 1);
      // The explicit retry starts the saved queue in order, and brings an
      // archived task back to the lists.
      resumed.resumeQueue("alice", t.id);
      assert.ok(resumed.store.find(t.id, "alice", "exclude"));

      await until(
        () => resumed.store.get(t.id, "alice").status === "completed",
      );

      assert.deepEqual(
        resumed.store.messages.delivered(t.id).map((m) => m.message),
        mode === "empty" ? [] : ["waiting", "last"],
      );
    } finally {
      await resumed.close();
    }
  },
);
