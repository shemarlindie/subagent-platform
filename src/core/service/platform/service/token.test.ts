import assert from "node:assert/strict";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { assertPrivate } from "../../../../../tests/support/private-file.ts";
import { ensureDataDirectory } from "./private-storage.ts";
import { adminToken } from "./token.ts";

const data = (t: import("vitest").TestContext) => testDirectory(t, "ac-token-");

test.runIf(process.platform === "win32")(
  "new service files inherit owner-only access",
  async (t) => {
    const dir = join(await data(t), "service data");
    ensureDataDirectory(dir);
    const log = join(dir, "service.log");
    await writeFile(log, "started");
    await assertPrivate(log, true);
  },
);

test("generates an owner-only token once and reuses it", async (t) => {
  const dir = await data(t);
  const token = adminToken(dir, {});
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(await readFile(join(dir, "admin-token"), "utf8"), token);
  await assertPrivate(join(dir, "admin-token"));
  assert.equal(adminToken(dir, {}), token);
});

test("regenerates an empty token file and tightens its permissions", async (t) => {
  const dir = await data(t);
  const path = join(dir, "admin-token");
  await writeFile(path, "\n", { mode: 0o644 });
  const token = adminToken(dir, {});
  assert.equal(token.length, 43);
  await assertPrivate(path);
});

test("tightens permissions on an existing token file", async (t) => {
  const dir = await data(t);
  const path = join(dir, "admin-token");
  await writeFile(path, "persisted-token\n", { mode: 0o644 });
  assert.equal(adminToken(dir, {}), "persisted-token");
  await assertPrivate(path);
});

test("rejects short overrides without touching the file", async (t) => {
  const dir = await data(t);

  assert.throws(
    () => adminToken(dir, { SUBAGENT_PLATFORM_TOKEN: "short" }),
    /at least 32 characters/,
  );

  const long = "x".repeat(32);

  assert.equal(adminToken(dir, { SUBAGENT_PLATFORM_TOKEN: long }), long);

  await assert.rejects(stat(join(dir, "admin-token")));
});
