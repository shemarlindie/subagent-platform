import assert from "node:assert/strict";

import { expect, test, type TestContext } from "vitest";

import { edit } from "../../../src/core/service/features/changes/changes-test-harness.ts";
import { TurnEdits } from "../../../src/core/service/features/changes/turn-edits.ts";
import type {
  Provider,
  RunContext,
} from "../../../src/core/service/features/providers/types.ts";
import { chatRead } from "../../../src/core/service/features/tasks/conversation/chat-read.ts";
import type { pollMessages } from "../../../src/core/service/features/tasks/conversation/message-poll.ts";
import { callTool } from "../../../src/core/service/platform/server/tools.ts";
import { testHost } from "../../support/helpers.ts";
import { workspaceFixture } from "./workspace-test-harness.ts";

async function start(
  context: TestContext,
  worker?: Pick<Provider, "run" | "retainsExecution">,
) {
  const { c, provider, repo, done } = await workspaceFixture(context, {
    "old.txt": "old\n",
  });

  Object.assign(provider, worker);

  const { id } = await c.start(
    "alice",
    { provider: provider.id, repository: repo, description: "Edit files" },
    testHost,
  );

  const args = { task_id: id };

  const parent = (after = 0, wait_seconds = 0) =>
    callTool(
      c,
      "alice",
      "list_messages",
      { ...args, after, wait_seconds },
      testHost,
    ) as ReturnType<typeof pollMessages>;

  const get = (message_id: string) =>
    callTool(c, "alice", "get_message", { ...args, message_id }, testHost);

  const chat = (after = 0) =>
    chatRead(c.store, c.attachments, c.store.get(id, "alice"), { after });

  return { c, id, done: () => done(id), parent, get, chat };
}

test("a late child refreshes its original reply across a follow-up, including a complete reversion", async (context) => {
  const ready = Promise.withResolvers<RunContext>();
  const finish = Promise.withResolvers<void>();

  const { c, id, done, parent, get, chat } = await start(context, {
    retainsExecution: true,
    async run(ctx) {
      ctx.fileChanged(edit("one.txt", "", "a\n".repeat(10), { created: true }));
      ctx.execution?.publishRoot({ reply: "First" }, Date.now());
      ready.resolve(ctx);
      await finish.promise;

      return { reply: "Second" };
    },
  });

  const ctx = await ready.promise;

  try {
    const first = await parent();
    const panel = chat();
    const reply = first.messages.at(-1);
    assert.equal(reply?.kind, "reply");
    expect(reply.changes?.additions).toBe(10);
    await c.send("alice", id, "Keep going", "user");
    assert.ok(await ctx.execution?.nextRoot());
    const cursor = (await parent(first.next_cursor)).next_cursor;
    const waiting = parent(cursor, 5);

    ctx.fileChanged(
      edit("one.txt", "a\n".repeat(10), "a\na\n", { source: "command" }),
      1,
    );

    const late = await waiting;

    expect(late.messages).toEqual([
      {
        ...reply,
        changes: {
          files: [
            {
              path: "one.txt",
              status: "added",
              source: "command",
              additions: 2,
              deletions: 0,
              incomplete: false,
            },
          ],
          additions: 2,
          deletions: 0,
        },
      },
    ]);

    expect(
      chat(panel.next_cursor).items.find((item) => item.id === reply.id),
    ).toMatchObject({ event_id: reply.event_id, message: late.messages[0] });

    expect(await get(reply.id)).toEqual({ message: late.messages[0] });
    ctx.fileChanged(edit("one.txt", "a\na\n", "", { deleted: true }), 1);

    expect((await parent(late.next_cursor)).messages).toEqual([
      { ...reply, changes: undefined },
    ]);

    ctx.editUnrecorded("binary.bin", "tool");
    ctx.editUnrecorded();
  } finally {
    finish.resolve();
  }

  await done();
  const last = (await parent()).messages.at(-1);

  expect(last).toMatchObject({
    kind: "reply",
    turn: 2,
    changes: {
      additions: 0,
      deletions: 0,
      unrecorded_commands: true,
      files: [
        {
          path: "binary.bin",
          incomplete: true,
          additions: null,
          deletions: null,
        },
      ],
    },
  });

  await expect(
    callTool(c, "bob", "list_messages", { task_id: id }, testHost),
  ).rejects.toThrow(/Task not found/);
});

test("an edit without a final reply belongs to the failed outcome in both message tools and chat", async (context) => {
  const { done, parent, get, chat } = await start(context, {
    async run(ctx) {
      ctx.emit("agent.message", { role: "assistant", text: "Working" });
      ctx.fileChanged(edit("old.txt", "old\n", "", { deleted: true }));
      throw new Error("Stopped");
    },
  });

  await done();
  const { messages } = await parent();
  const outcome = messages.at(-1);
  assert.equal(outcome?.kind, "outcome");

  expect(outcome).toMatchObject({
    outcome: "failed",
    changes: { files: [{ path: "old.txt", status: "deleted", deletions: 1 }] },
  });

  expect(messages.filter((m) => m.changes)).toEqual([outcome]);

  expect(await get(outcome.id)).toEqual({ message: outcome });

  expect(chat().items.at(-1)).toMatchObject({
    id: outcome.id,
    changes: outcome.changes,
    outcome: "failed",
  });
});

test("restart shows only committed edits on the interrupted turn", async (context) => {
  const { c, done, parent } = await start(context);
  const task = await done();
  task.turn++;
  task.status = "running";
  c.store.save(task);
  c.store.event(task, "task.started", { turn: task.turn });
  const edits = new TurnEdits(c.store, task);
  edits.record(edit("old.txt", "old\n"));

  expect(() =>
    c.store.transaction(() => {
      edits.record(edit("old.txt", "after\n", "old\n"));
      throw new Error("Rollback");
    }),
  ).toThrow("Rollback");

  edits.record(edit("old.txt", "after\n", "new\ntext\n"));
  await c.recover();

  const { messages } = await parent();

  expect(messages.at(-1)).toMatchObject({
    kind: "outcome",
    turn: 2,
    outcome: "interrupted",
    runtime_ms: null,
    changes: { additions: 2, deletions: 1 },
  });
});
