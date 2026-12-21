import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { ensureDataDirectory } from "./private-storage.ts";
import { adminToken } from "./token.ts";

const data = (t: import("vitest").TestContext) => testDirectory(t, "ac-token-");

async function assertPrivate(path: string, inherited = false) {
  if (process.platform !== "win32") {
    assert.equal((await stat(path)).mode & 0o777, 0o600);

    return;
  }

  const script = `
$ErrorActionPreference = 'Stop'
$acl = [IO.File]::GetAccessControl($env:TOKEN_FILE)
$rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
${inherited ? "$rules[0].IsInherited" : "$acl.AreAccessRulesProtected"} -and $rules.Count -eq 1 -and $rules[0].IdentityReference -eq $user`;

  const result = execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      env: { ...process.env, TOKEN_FILE: path },
      encoding: "utf8",
      windowsHide: true,
    },
  );

  assert.equal(result.trim(), "True");
}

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
