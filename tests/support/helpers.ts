import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server as HttpServer } from "node:http";
import type { Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { TestContext } from "vitest";

/** The requesting host, for tests where the host doesn't matter. */
export const testHost = { id: "codex", defaultProvider: "claude" };

/** Create a scratch directory and remove it after the test's later cleanup hooks. */
export async function testDirectory(t: TestContext, prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));

  t.onTestFinished(() =>
    rm(dir, { recursive: true, force: true, maxRetries: 6 }),
  );

  return dir;
}

/** Bind a test server to a free loopback port. The caller owns shutdown. */
export async function listenOnFreePort(server: Server) {
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  return address.port;
}

/** Serve HTTP on loopback and close active connections when the test finishes. */
export async function serveTestServer(t: TestContext, server: HttpServer) {
  const port = await listenOnFreePort(server);

  t.onTestFinished(async () => {
    // Handoff tests can stop their server before teardown.
    if (!server.listening) return;

    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  });

  return `http://127.0.0.1:${port}`;
}
