import assert from "node:assert/strict";

import { codexHost } from "../src/hosts/codex/service/host.ts";

/** The signed-in checks use the Codex host's settings for their disposable projects. */
export function configureClaude(control, claude) {
  control.settings.update(
    "verification",
    { set: { providers: { claude } } },
    codexHost,
  );
}

/** Only the parity scenario needs external MCP servers. Never accept a different review. */
export function fixtureApproval(task, repository, servers = false) {
  const review = task.project_review;
  assert.equal(review?.kind, "allow", review?.error);
  assert.equal(review.provider, "claude");
  assert.equal(review.repository, repository);
  assert.equal(review.source, repository);
  assert.ok(!servers || review.offer_servers);

  return {
    action: "allow",
    requests: [{ task_id: task.id, request_id: review.id }],
    ...(review.offer_servers && { servers }),
  };
}

/** Confirm the fixture on first use. Later tasks must honor its saved choice. */
export async function startClaude(control, args, servers = false) {
  const task = await control.start("verification", args, codexHost);
  if (!task.project_review) return task;

  await control.reviews.answer(
    "verification",
    fixtureApproval(task, args.repository, servers),
  );

  const started = control.store.get(task.id, "verification");

  assert.equal(
    started.project_review,
    undefined,
    started.project_review?.error,
  );

  return started;
}
