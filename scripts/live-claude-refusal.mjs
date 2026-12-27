import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { waitForTask } from "./live-claude-edits.mjs";
import { startClaude } from "./live-claude-project.mjs";

/**
 * Where Claude Code can't sandbox Bash, a required sandbox refuses the turn.
 * The refused follow-up reaches the same session with the next message.
 */
export async function runRefusalScenario({ control, store, taskBase }) {
  const [first, second] = [randomUUID(), randomUUID()];

  const task = await startClaude(control, {
    ...taskBase,
    worker_profile: "reviewer",
    description: `The first code is ${first}. Reply READY. Use no tools.`,
    budget: { max_runtime_minutes: 2, max_cost_usd: 0.25 },
  });

  const { session_id } = await waitForTask(control, store, task, 70_000);

  const send = async (sandbox, message) => {
    const current = store.get(task.id, "verification");
    current.provider_options.claude.claude_policy.sandbox = sandbox;
    store.save(current);
    await control.send("verification", task.id, message, "user");
  };

  await send(true, `The second code is ${second}. Reply READY. Use no tools.`);
  const deadline = Date.now() + 30_000;

  while (store.get(task.id, "verification").status !== "failed") {
    assert.ok(Date.now() < deadline, "The turn wasn't refused");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  const refused = store.get(task.id, "verification");
  assert.match(refused.error, /sandbox/i);

  await send(false, "Reply with the first and second codes. Use no tools.");
  const ended = await waitForTask(control, store, task, 70_000);
  const reply = String(store.latestEvent(task.id, "agent.reply")?.data.text);
  assert.ok(reply.includes(first) && reply.includes(second), reply);
  assert.equal(ended.session_id, session_id);

  console.log(
    JSON.stringify({
      phase: "verified",
      refusal: refused.error,
      refused_message_delivered: true,
      same_native_session: true,
      cost_usd: ended.session_cost_usd,
    }),
  );
}
