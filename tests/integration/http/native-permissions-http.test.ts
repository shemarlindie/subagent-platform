import assert from "node:assert/strict";
import { resolve } from "node:path";

import { test, type TestContext } from "vitest";

import { application } from "../../../src/core/service/platform/server/app.ts";
import { Auth } from "../../../src/core/service/platform/server/auth.ts";
import { codexHost } from "../../../src/hosts/codex/service/host.ts";
import { setupClaudePermissions } from "../../../src/providers/claude/service/configuration/permissions-test-harness.ts";
import { testHost } from "../../support/helpers.ts";
import {
  jsonPost,
  listenOnLoopback,
  mcpResponseJson,
  sessionCookie,
} from "./http-test-harness.ts";

async function setup(t: TestContext) {
  const { c, request } = await setupClaudePermissions();

  c.settings.update(
    "local",
    {
      set: { providers: { claude: { permission_mode: "acceptEdits" } } },
    },
    testHost,
  );

  const app = application(
    c,
    new Auth("test-token"),
    [codexHost],
    "http://127.0.0.1:17317",
    resolve("dist/app.html"),
  );

  const base = await listenOnLoopback(t, app);
  const post = jsonPost(base);

  return { c, post, request };
}

test("HTTP MCP resolves the extension permission setting regardless of host metadata", async (t) => {
  const { c, post, request } = await setup(t);

  const res = await post(
    "/mcp",
    {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "start_task",
        arguments: request,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": {
            name: "permission-tests",
            version: "1",
          },
          "io.modelcontextprotocol/clientCapabilities": {},
          "codex/sandbox-state-meta": {
            sandboxPolicy: { type: "workspace-write" },
            approvalPolicy: "untrusted",
          },
        },
      },
    },
    {
      Authorization: "Bearer test-token",
      Accept: "application/json, text/event-stream",
      "Mcp-Method": "tools/call",
      "Mcp-Name": "start_task",
      "MCP-Protocol-Version": "2026-07-28",
    },
  );

  assert.equal(res.status, 200);
  const started = mcpResponseJson(await res.text());

  assert.equal(
    started.result.isError,
    undefined,
    started.result.content?.[0]?.text,
  );

  const task = started.result.structuredContent.result;
  assert.equal(task.provider_options.claude.permission_mode, "acceptEdits");
  assert.equal(task.provider_options.claude.permission_source, "setting");

  assert.equal(
    c.store.get(task.id, "local").provider_options?.claude?.permission_mode,
    "acceptEdits",
  );
});

test("cookie-authenticated user tasks use the extension permission setting", async (t) => {
  const { post, request } = await setup(t);

  const login = await post("/api/login", { token: "test-token" });
  const cookie = sessionCookie(login);

  const res = await post("/api/user-tools/app_start_task", request, {
    Cookie: cookie,
    "X-Subagent-Platform": "1",
    "X-Codex-Parent-Permissions": JSON.stringify({
      provider: "claude",
      permission_mode: "bypassPermissions",
    }),
  });

  assert.equal(res.status, 200);
  const { result } = await res.json();
  assert.equal(result.provider_options.claude.permission_mode, "acceptEdits");
  assert.equal(result.provider_options.claude.permission_source, "setting");
});
