import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { open, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { assertPrivate } from "../../../../../tests/support/private-file.ts";
import { windowsPowerShell } from "./environment.ts";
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

test("tightens permissions on an existing token file in place while a reader holds it open", async (t) => {
  const dir = await data(t);
  const path = join(dir, "admin-token");
  await writeFile(path, "persisted-token\n", { mode: 0o644 });
  const reader = await open(path);
  t.onTestFinished(() => reader.close());
  const { ino } = await reader.stat({ bigint: true });

  assert.equal(adminToken(dir, {}), "persisted-token");
  assert.equal((await stat(path, { bigint: true })).ino, ino);
  assert.equal(await readFile(path, "utf8"), "persisted-token\n");
  await assertPrivate(path);
});

test.runIf(process.platform === "win32")(
  "reports a locked token file without replacing it",
  async (t) => {
    const dir = await data(t);
    const path = join(dir, "admin-token");
    await writeFile(path, "persisted-token");

    const lock = spawn(
      windowsPowerShell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$file = [IO.File]::Open($env:LOCKED_FILE, 'Open', 'Read', 'None'); 'locked'; [Console]::In.ReadLine(); $file.Dispose()",
      ],
      { env: { ...process.env, LOCKED_FILE: path }, windowsHide: true },
    );

    const exited = once(lock, "exit");
    t.onTestFinished(() => void lock.kill());
    await once(lock.stdout, "data");
    assert.throws(() => adminToken(dir, {}), { code: "EBUSY" });
    lock.stdin.end("\n");
    await exited;
    assert.equal(await readFile(path, "utf8"), "persisted-token");
  },
);

test.runIf(process.platform === "win32")(
  "a failed permission change names the file and leaves out the script",
  async (t) => {
    const missing = join(await data(t), "missing");

    assert.throws(
      () => adminToken(missing, {}),
      (error: Error) => {
        assert.ok(error.message.includes(join(missing, "admin-token")));
        assert.doesNotMatch(error.message, /PRIVATE_|SetAccessRule|-Command/);
        assert.equal(error.cause, undefined);

        return true;
      },
    );
  },
);

test("accepts overrides of at least 32 characters without touching the file", async (t) => {
  const dir = await data(t);

  assert.throws(
    () => adminToken(dir, { SUBAGENT_PLATFORM_TOKEN: "short" }),
    /at least 32 characters/,
  );

  const long = "x".repeat(32);

  assert.equal(adminToken(dir, { SUBAGENT_PLATFORM_TOKEN: long }), long);

  await assert.rejects(stat(join(dir, "admin-token")));
});
