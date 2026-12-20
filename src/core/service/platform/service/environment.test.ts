import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { test, vi } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";

/** The data directory lookup of a newly started process. */
async function startProcess() {
  vi.resetModules();
  const { dataDirectory } = await import("./environment.ts");

  return () => dataDirectory({});
}

test("the default data directory keeps an install that has only the legacy one", async (t) => {
  const home = await testDirectory(t, "subagent-platform-home-");
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  const shared = join(home, ".local", "share");
  const current = join(shared, "subagent-platform");
  const legacy = join(shared, "subagent-extension-for-codex");

  assert.equal((await startProcess())(), current);

  await mkdir(legacy, { recursive: true });
  const running = await startProcess();
  assert.equal(running(), legacy);

  // A running process keeps its directory when the new one appears.
  await mkdir(current);
  assert.equal(running(), legacy);
  assert.equal((await startProcess())(), current);
});
