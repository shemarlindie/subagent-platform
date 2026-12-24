import assert from "node:assert/strict";

import { test } from "vitest";

import { retryable, serviceClient } from "./service-client.ts";

test("retries refused connections always, and resets only for read-only calls", () => {
  const error = (code: string) => ({ cause: { code } });

  assert.equal(retryable(error("ECONNREFUSED")), true);
  assert.equal(retryable(error("ECONNRESET")), false);
  assert.equal(retryable(error("ECONNRESET"), true), true);
  assert.equal(retryable(error("UND_ERR_SOCKET"), true), true);
  assert.equal(retryable(error("ETIMEDOUT"), true), false);
});

test("connects again once the service it found has stopped", async () => {
  const stopped = Promise.withResolvers<void>();
  let connections = 0;

  const client = serviceClient(async () => {
    connections++;

    return { origin: "", token: "", closed: stopped.promise };
  });

  await client.connect();
  await client.connect();
  assert.equal(connections, 1);

  stopped.resolve();
  await stopped.promise;
  await client.connect();
  assert.equal(connections, 2);
});
