import assert from "node:assert/strict";

import { test } from "vitest";

import { testHost } from "../../../../../../tests/support/helpers.ts";
import { callTool } from "../../../platform/server/tools.ts";
import {
  input,
  latestReply,
  pendingInput,
  setup,
  TestProvider,
  until,
} from "../runtime/control-test-harness.ts";

test("a parent can answer a worker's question when the user decides permissions", async () => {
  const provider = new TestProvider();
  const question = { question: "Which approach?" };

  provider.run = async (ctx) => ({
    reply: JSON.stringify(
      await ctx.input("AskUserQuestion", question, ctx.signal),
    ),
  });

  const { c, store, repo } = await setup(provider);
  assert.equal(c.settings.values("alice", testHost).approvals.decider, "user");
  const task = await c.start("alice", input(repo), testHost);
  await until(() => !!store.get(task.id, "alice").pending_input);
  const answers = { "Which approach?": "Option A" };

  await callTool(
    c,
    "alice",
    "respond",
    {
      task_id: task.id,
      request_id: pendingInput(store, task.id).id,
      type: "question",
      answers,
    },
    testHost,
  );

  await until(() => store.get(task.id, "alice").status === "completed");

  assert.deepEqual(JSON.parse(latestReply(store, task.id)).input, {
    ...question,
    answers,
  });
});
