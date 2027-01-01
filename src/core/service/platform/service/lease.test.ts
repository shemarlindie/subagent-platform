import assert from "node:assert/strict";
import { access, mkdir, readFile, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { ExistingServiceError, lease } from "./lease.ts";

const data = (t: import("vitest").TestContext) => testDirectory(t, "ac-lease-");

test("service lock validates a live PID and prevents concurrent recovery", async (t) => {
  const dir = await data(t);
  const release = await lease(dir);

  await assert.rejects(lease(dir), (error) => {
    assert.ok(error instanceof ExistingServiceError);
    assert.equal(error.pid, process.pid);
    assert.equal(error.lockFile, join(dir, "service.pid"));
    assert.match(error.message, /live service/);

    return true;
  });

  release();
  await assert.rejects(access(join(dir, "service.pid")));
  const release2 = await lease(dir);
  release2();
});

test("stale lock recovery requires an absent process and malformed lock fails closed", async (t) => {
  const dir = await data(t);
  await writeFile(join(dir, "service.pid"), "99999999");
  const release = await lease(dir);
  release();
  await writeFile(join(dir, "service.pid"), "not-a-pid");
  await assert.rejects(lease(dir), /service lock is invalid/);
});

test("reclaims a lock left by this PID before a new lease was acquired", async (t) => {
  const dir = await data(t);
  await writeFile(join(dir, "service.pid"), String(process.pid));

  const release = await lease(dir);

  assert.equal(
    await readFile(join(dir, "service.pid"), "utf8"),
    String(process.pid),
  );

  release();
  await assert.rejects(access(join(dir, "service.pid")));
});

test("waits for another launcher to finish reclaiming a stale lock", async (t) => {
  const dir = await data(t);
  const reclaim = join(dir, "service-reclaim.lock");
  const lock = join(dir, "service.pid");
  await writeFile(lock, "99999999");
  await mkdir(reclaim);

  const acquired = lease(dir);
  const whileHeld = await readFile(lock, "utf8");
  await rmdir(reclaim);

  (await acquired)();
  assert.equal(whileHeld, "99999999");
});
