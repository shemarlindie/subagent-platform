import assert from "node:assert/strict";

import { test } from "vitest";

import { steps } from "../../../../shared/tasks/plan-test-harness.ts";
import { eventData, until } from "./control-test-harness.ts";
import { startHeldTask } from "./turn-checkpoints-test-harness.ts";

test("a wrap-up checks off the plan and reaches the reply, unless a steer follows it", async () => {
  // The test acknowledges each steer before the fixture finishes its reply.
  const { c, store, task, context, turns } = await startHeldTask("[late]", 2);
  const plan = () => store.get(task.id, "alice").plan?.steps;
  context.planUpdated(steps("in_progress", "pending"));

  // A wrap-up that breaks the field rules changes nothing.
  assert.throws(
    () => context.wrappedUp({ recap: "Done.", blocked: true }),
    /actions and blocked need an ask/,
  );

  assert.deepEqual(plan(), steps("in_progress", "pending"));
  context.wrappedUp({ recap: "Both steps are done." });
  assert.deepEqual(plan(), steps("completed", "completed"));

  // The work goes on after a steer, so the held wrap-up is dropped.
  const steer = await c.send("alice", task.id, "Also b", "user", {
    delivery: "steer",
  });

  context.steerTaken(steer.message_id);
  turns.release();
  await until(() => store.get(task.id, "alice").status === "completed");

  assert.equal(eventData(store, task.id, "agent.reply")[0]?.wrap_up, undefined);

  // The next turn's latest wrap-up rides on its reply.
  await c.send("alice", task.id, "Next", "user");
  const next = await turns.ready(2);

  const wrapUp = {
    recap: "Both steps are done.",
    ask: "Commit it?",
    actions: [{ label: "Yes, commit" }, { label: "Not yet" }],
  };

  next.wrappedUp({ recap: "Almost." });
  next.wrappedUp(wrapUp);
  turns.release(2);
  await until(() => eventData(store, task.id, "agent.reply").length === 2);

  assert.deepEqual(
    eventData(store, task.id, "agent.reply")[1]?.wrap_up,
    wrapUp,
  );
});
