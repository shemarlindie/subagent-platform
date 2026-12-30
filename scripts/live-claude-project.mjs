import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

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

/** Return the observed terminal state. Each scenario owns its approvals and assertions. */
export async function waitForTurn(read, timeoutMs, observe) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const task = await read();
    observe?.(task);

    if (["completed", "failed", "interrupted"].includes(task.status)) {
      return task;
    }

    await delay(100);
  }

  throw new Error("Timed out waiting for the verification turn");
}

/** Answer fixture tool requests and wait for execution to stop before a follow-up. */
export async function waitForTask(control, store, task, timeoutMs = 185000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const current = store.get(task.id, "verification");

    if (current.pending_input) {
      const request = current.pending_input;

      // A command retried outside the sandbox stays denied.
      const allowed =
        [
          "Read",
          "Write",
          "Edit",
          "NotebookEdit",
          "Bash",
          "Agent",
          "Task",
        ].includes(request.tool) && !request.input.dangerouslyDisableSandbox;

      control.input(
        "verification",
        task.id,
        request.id,
        allowed,
        undefined,
        allowed ? undefined : "Only the named fixture tools are approved",
      );
    }

    if (
      !control.active.has(task.id) &&
      ["completed", "failed", "interrupted"].includes(current.status)
    ) {
      assert.equal(current.status, "completed", current.error);

      return current;
    }

    await delay(100);
  }

  throw new Error(`Verification timed out for ${task.id}`);
}

/** Report success only when the primary checkout has no changes or untracked files. */
export function reportVerified(repo, evidence) {
  assert.equal(
    execFileSync("git", ["-C", repo, "status", "--porcelain"], {
      encoding: "utf8",
    }),
    "",
  );

  console.log(
    JSON.stringify({ phase: "verified", ...evidence, primary_clean: true }),
  );
}
