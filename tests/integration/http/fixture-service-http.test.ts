import assert from "node:assert/strict";
import { resolve } from "node:path";

import { createServer } from "vite";
import { test } from "vitest";

import { fixtureServicePlugin } from "../../../dev/panel/fixture-service/plugin.ts";

test("the Vite fixture-service route serializes service errors as JSON", async () => {
  const server = await createServer({
    configFile: false,
    appType: "custom",
    root: resolve(import.meta.dirname, "../../../dev/panel/host"),
    plugins: [fixtureServicePlugin()],
    server: { host: "127.0.0.1", port: 0, strictPort: true },
  });

  try {
    await server.listen();
    const address = server.httpServer?.address();
    assert.ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;

    const response = await fetch(`${origin}/fixture-service/tools/list_tasks`, {
      method: "POST",
      body: "{}",
    });

    assert.equal(response.status, 400);

    assert.deepEqual(await response.json(), {
      error: "The fixture service does not serve list_tasks",
    });
  } finally {
    await server.close();
  }
});
