import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { TestContext } from "vitest";

export function waitForListening(server: Server): Promise<void> {
  if (server.listening) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      server.off("listening", onListening);
      server.off("error", onError);
    };

    const onListening = () => {
      cleanup();
      resolve();
    };

    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };

    server.once("listening", onListening);
    server.once("error", onError);
  });
}

/** Create a scratch directory and remove it after the test's later cleanup hooks. */
export async function testDirectory(t: TestContext, prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.onTestFinished(() => rm(dir, { recursive: true, force: true }));

  return dir;
}

/** Bind a test server to a free loopback port. The caller owns shutdown. */
export async function listenOnFreePort(server: Server) {
  await waitForListening(server.listen(0, "127.0.0.1"));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  return address.port;
}
