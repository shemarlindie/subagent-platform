import assert from "node:assert/strict";
import {
  createServer,
  type RequestListener,
  type ServerResponse,
} from "node:http";

import { test, vi, type TestContext } from "vitest";

import {
  serviceClient,
  type ServiceConnection,
} from "../../../src/core/service/platform/service/service-client.ts";
import { serveTestServer } from "../../support/helpers.ts";
import { freePort } from "../../support/service.ts";

/** A loopback service answering with `handler`, and how many requests it got. */
async function fakeService(t: TestContext, handler: RequestListener) {
  let requests = 0;
  const presence = Promise.withResolvers<ServerResponse>();

  const server = createServer((req, res) => {
    if (req.url === "/api/service/presence") {
      presence.resolve(res);
      res.flushHeaders();

      return;
    }

    requests++;
    handler(req, res);
  });

  const origin = await serveTestServer(t, server);

  return {
    connection: { origin, token: "token" },
    requests: () => requests,
    presence: presence.promise,
  };
}

const ok: RequestListener = (_req, res) => res.end('{"result":"ok"}');

/** Closes the socket without answering, as a service exiting mid-call does. */
const reset: RequestListener = (req) => req.socket.destroy();

/** A connect function returning each connection in turn, counting calls. */
function connections(...list: ServiceConnection[]) {
  let calls = 0;

  return {
    connect: async () => {
      const connection = list[Math.min(calls++, list.length - 1)];
      assert.ok(connection);

      return connection;
    },
    calls: () => calls,
  };
}

test("a call to a stopped service reconnects and is sent again", async (t) => {
  const stopped = {
    origin: `http://127.0.0.1:${await freePort()}`,
    token: "old",
  };

  const live = await fakeService(t, ok);
  const { connect, calls } = connections(stopped, live.connection);
  const client = serviceClient(connect);

  const response = await client.post("tools/start_task", {}, { timeout: 5000 });

  assert.deepEqual(await response.json(), { result: "ok" });
  assert.equal(calls(), 2);
});

test("the client reuses its connection until the presence stream closes", async (t) => {
  const live = await fakeService(t, ok);
  const { connect, calls } = connections(live.connection);
  const client = serviceClient(connect);
  await client.connect();
  await client.connect();
  assert.equal(calls(), 1);

  (await live.presence).end();

  await vi.waitFor(async () => {
    await client.connect();
    assert.equal(calls(), 2);
  });
});

test("a connection to a draining service reconnects as soon as it exits", async (t) => {
  const exit = Promise.withResolvers<void>();
  const old = await fakeService(t, ok);
  const live = await fakeService(t, ok);

  const { connect, calls } = connections(
    { ...old.connection, draining: () => exit.promise },
    live.connection,
  );

  const client = serviceClient(connect);
  await client.connect();
  assert.equal(calls(), 1);

  // Without another call, the client connects again, which starts this version.
  exit.resolve();
  await vi.waitFor(() => assert.equal(calls(), 2));
  await client.post("tools/list_tasks", {}, { timeout: 5000 });
  assert.equal(old.requests(), 0);
  assert.equal(live.requests(), 1);
});

test("a reset write is not sent again", async (t) => {
  const exiting = await fakeService(t, reset);
  const live = await fakeService(t, ok);

  const write = connections(exiting.connection, live.connection);

  await assert.rejects(
    serviceClient(write.connect).post(
      "tools/start_task",
      {},
      { timeout: 5000 },
    ),
  );

  assert.equal(write.calls(), 1);
  assert.equal(live.requests(), 0);
});

test("a reset read reconnects and closes the old presence stream", async (t) => {
  const old = await fakeService(t, reset);
  const live = await fakeService(t, ok);
  const { connect, calls } = connections(old.connection, live.connection);
  const client = serviceClient(connect);
  await client.connect();
  const previous = await old.presence;

  const response = await client.post(
    "tools/list_tasks",
    {},
    { timeout: 5000, readOnly: true },
  );

  assert.equal(response.status, 200);
  await vi.waitFor(() => assert.ok(previous.closed));
  assert.equal((await live.presence).closed, false);
  await client.connect();
  assert.equal(calls(), 2);
});

test("a failed connection attempt is forgotten, and a slow one times out", async (t) => {
  const live = await fakeService(t, ok);
  let attempts = 0;

  const client = serviceClient(async () => {
    if (++attempts === 1) throw new Error("Service startup failed");

    return live.connection;
  });

  await assert.rejects(
    client.post("tools/list_tasks", {}, { timeout: 5000 }),
    /Service startup failed/,
  );

  const response = await client.post("tools/list_tasks", {}, { timeout: 5000 });

  assert.equal(response.status, 200);

  const slow = serviceClient(() => new Promise(() => {}), 50);

  await assert.rejects(
    slow.post("tools/list_tasks", {}, { timeout: 5000 }),
    /did not start within 0\.05 s/,
  );
});
