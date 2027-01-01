import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { TestContext } from "vitest";

import { serviceEnv, type Service } from "./service.ts";

/** Starts a built proxy against `service`, without the user's overrides. */
export function proxyTransport(
  service: Service,
  overrides: Record<string, string> = {},
  entry = "dist/stdio.js",
) {
  const path = resolve(entry);
  assert.ok(existsSync(path), `Missing ${entry}. Run npm run build first.`);

  return new StdioClientTransport({
    command: process.execPath,
    args: [path],
    env: serviceEnv(service, overrides),
    stderr: "pipe",
  });
}

/** Connects a client to a built proxy for `service`. */
export async function proxy(
  t: TestContext,
  ...options: Parameters<typeof proxyTransport>
) {
  const client = new Client(
    { name: "stdio-proxy-test", version: "1" },
    { capabilities: { elicitation: { form: {} } } },
  );

  const transport = proxyTransport(...options);

  let stderr = "";
  transport.stderr?.on("data", (chunk: Buffer) => (stderr += chunk));
  t.onTestFinished(() => client.close());
  await client.connect(transport);

  const { pid } = transport;
  assert.ok(pid);

  return { client, pid, stderr: () => stderr };
}
