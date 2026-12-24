import assert from "node:assert/strict";

import type { AccountInfo, query } from "@anthropic-ai/claude-agent-sdk";
import { onTestFinished, test, vi } from "vitest";

import { readyClaudeCli } from "../../../../../tests/support/claude-cli.ts";
import { ClaudeSignInEnd } from "../configuration/sign-in.ts";
import { ClaudeAgentProvider } from "./provider.ts";

const signedOut: AccountInfo = {
  apiProvider: "firstParty",
  tokenSource: "none",
};

/** A provider whose sessions report `account()`, with their launch options. */
function signIn(
  account: () => AccountInfo | Promise<AccountInfo>,
  endsAt?: string,
) {
  const launch = vi.fn(() => ({
    initializationResult: async () => ({
      account: await account(),
      models: [{ value: "haiku", displayName: "Haiku", description: "" }],
    }),
    close: () => {},
  }));

  const provider = new ClaudeAgentProvider(
    launch as unknown as typeof query,
    readyClaudeCli,
    false,
    new ClaudeSignInEnd(async () => endsAt),
  );

  return { provider, launch };
}

test("a signed-out Claude can't start tasks in a project until a start or recheck finds a sign-in", async () => {
  let account = signedOut;
  const { provider, launch } = signIn(() => account);
  const readiness = await provider.readiness({}, "/project");

  assert.equal(readiness.ready, false);
  assert.equal(readiness.message, "Run claude auth login, then recheck.");
  assert.equal(readiness.details.problem, "signed_out");

  account = { apiProvider: "firstParty", subscriptionType: "Claude Pro" };
  assert.equal((await provider.readiness({}, "/project")).ready, false);

  const start = await provider.readiness({ retryFailed: true }, "/project");
  assert.equal(start.ready, true);

  // The models come from the session that read the sign-in.
  await provider.models(undefined, "/project");
  assert.equal(launch.mock.calls.length, 2);

  // About's recheck reads a cached sign-in again.
  account = signedOut;
  const { readiness: recheck } = await provider.about(true, "/project");
  assert.equal(recheck.ready, false);
});

test.each<[string, AccountInfo]>([
  ["key", { ...signedOut, apiKeySource: "ANTHROPIC_API_KEY" }],
  ["token", { ...signedOut, tokenSource: "ANTHROPIC_AUTH_TOKEN" }],
  ["cloud provider", { apiProvider: "bedrock" }],
])("a project's own %s leaves Claude ready", async (_, account) => {
  const { provider } = signIn(() => account);
  assert.equal((await provider.readiness({}, "/project")).ready, true);
});

test("Claude stays ready when its sign-in can't be read", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());

  const failed = signIn(() => Promise.reject(new Error("Session ended")));
  assert.equal((await failed.provider.readiness({}, "/project")).ready, true);

  const slow = signIn(() => new Promise(() => {}));
  const check = slow.provider.readiness({}, "/project");
  await vi.advanceTimersByTimeAsync(10_000);
  assert.equal((await check).ready, true);

  // Without a project, whose settings can hold a key, nothing is checked.
  const { provider, launch } = signIn(() => signedOut);
  assert.equal((await provider.readiness()).ready, true);
  assert.equal(launch.mock.calls.length, 0);
});

test("readiness reports when the sign-in ends before any task runs", async () => {
  const endsAt = "2026-11-25T12:00:00.000Z";
  const { provider } = signIn(() => ({}), endsAt);

  assert.equal((await provider.readiness()).credential_expires_at, endsAt);
});
