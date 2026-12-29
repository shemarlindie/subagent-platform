import assert from "node:assert/strict";

import { test } from "vitest";

import { conversationTask, event } from "./conversation-test-harness.ts";
import { parentUpdate } from "./parent-updates.ts";

const task = conversationTask("Cache prices");

const reply = (turn: number) =>
  event(turn, "agent.reply", {
    text: "The cache has no store yet.",
    turn,
    wrap_up: {
      recap: "PriceCache has no store.",
      ask: "Which store?",
      actions: [{ label: "SQLite" }],
      blocked: true,
    },
  });

test("a blocked wrap-up waits on its answer like a request until the next turn", () => {
  assert.deepEqual(
    [reply(2), reply(1)].map((e) => {
      const update = parentUpdate(task, e, false);

      return [update?.kind, update?.text];
    }),
    [
      ["request", "Which store?"],
      ["reply", "The cache has no store yet."],
    ],
  );
});
