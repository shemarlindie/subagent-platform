import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
} from "node:http";
import { join, resolve } from "node:path";
import { json } from "node:stream/consumers";
import { pathToFileURL } from "node:url";

import { expect, test, vi, type TestContext } from "vitest";

import {
  challengeHeader,
  healthProof,
} from "../../../src/core/service/platform/service/health-proof.ts";
import { serviceIdentity } from "../../../src/core/service/platform/service/identity.ts";
import { isProcessRunning } from "../../../src/core/service/platform/service/process-info.ts";
import { listenOnFreePort, testDirectory } from "../../support/helpers.ts";
import { freePort, stopService, type Service } from "../../support/service.ts";
import { proxy, proxyTransport } from "../../support/stdio.ts";

/** A short idle grace, so the tests don't wait out the real one. */
const idleGrace = 500;

const token = "test-token";

/** A loopback service that the test controls. */
async function stubService(t: TestContext, listener: RequestListener) {
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    listener(req, res);
  });

  const port = await listenOnFreePort(server);

  t.onTestFinished(
    () => new Promise<void>((done) => server.close(() => done())),
  );

  return { data: await testDirectory(t, "stdio-proxy-"), port };
}

async function proxyWithStub(
  t: TestContext,
  listener: RequestListener,
  paneKey?: string,
) {
  return proxy(
    t,
    await stubService(t, listener),
    {
      SUBAGENT_PLATFORM_TOKEN: token,
      ...(paneKey && {
        SUBX_PANE_VERIFIER: createHash("sha256").update(paneKey).digest("hex"),
      }),
    },
    paneKey ? "dist/claude-code-stdio.js" : undefined,
  );
}

function answerHealth(req: IncomingMessage, res: ServerResponse, ready = true) {
  res.statusCode = ready ? 200 : 503;

  res.end(
    JSON.stringify({
      service: "subagent-platform",
      status: ready ? "ok" : "starting",
      apiVersion: serviceIdentity().apiVersion,
      proof: healthProof(token, String(req.headers[challengeHeader])),
    }),
  );
}

/** Waits for an idle stop, with ten seconds for the stop itself. */
async function waitForExit(pid: number) {
  await vi.waitFor(
    () =>
      assert.equal(
        isProcessRunning(pid),
        false,
        `process ${pid} is still running`,
      ),
    { timeout: idleGrace + 10000 },
  );
}

test("the proxy completes the MCP handshake while the service is still starting", async (t) => {
  let ready = false;
  const starting = Promise.withResolvers<void>();
  const stillStarting = Promise.withResolvers<void>();
  let observeCall = false;
  let prematureRequests = 0;

  const { client, stderr } = await proxyWithStub(t, (req, res) => {
    if (req.url === "/health") {
      answerHealth(req, res, ready);

      if (!ready) {
        starting.resolve();
        if (observeCall) stillStarting.resolve();
      }

      return;
    }

    if (!ready) {
      prematureRequests++;
      res.statusCode = 503;
      res.end(JSON.stringify({ error: "service is still starting" }));

      return;
    }

    if (req.headers.authorization !== `Bearer ${token}`) {
      res.statusCode = 401;
      res.end(JSON.stringify({ error: "unauthorized" }));

      return;
    }

    res.end(JSON.stringify({ result: { projects: [] } }));
  });

  await starting.promise;
  const { tools } = await client.listTools();

  assert.ok(tools.some((tool) => tool.name === "start_task"));

  // The first call waits for the service to become ready.
  let settled = false;

  const call = client
    .callTool({ name: "list_projects", arguments: {} })
    .finally(() => {
      settled = true;
    });

  // Cleanup can reject the call if an earlier assertion fails.
  void call.catch(() => {});

  // A later MCP request completes while the earlier tool call is still held.
  await client.ping();
  // The call must remain pending through another failed readiness probe.
  observeCall = true;
  await Promise.race([stillStarting.promise, call]);
  assert.equal(settled, false);
  ready = true;
  const result = await call;

  assert.ok(!result.isError, JSON.stringify(result.content));
  assert.equal(prematureRequests, 0);

  // Codex records this line, which tells a closed stdin from a signal.
  await client.close();
  assert.match(stderr(), /Proxy stopping: stdin closed/);
});

test("a failed call gives the service's message and says when a send was rejected", async (t) => {
  const { client } = await proxyWithStub(t, (req, res) => {
    if (req.url === "/health") return answerHealth(req, res);

    // The proxy lists projects to check its token when it connects.
    if (req.url?.endsWith("/list_projects")) {
      return res.end(JSON.stringify({ result: { projects: [] } }));
    }

    res.statusCode = 400;

    res.end(
      JSON.stringify(
        req.url?.endsWith("/send_message")
          ? { error: "Send refused", send_rejected: true }
          : { error: "Not found" },
      ),
    );
  });

  assert.deepEqual(
    await client.callTool({
      name: "send_message",
      arguments: { task_id: "task", message: "Next" },
    }),
    {
      isError: true,
      _meta: { send_rejected: true },
      content: [{ type: "text", text: "Send refused" }],
    },
  );

  assert.deepEqual(
    await client.callTool({
      name: "get_task",
      arguments: { task_id: "task" },
    }),
    { isError: true, content: [{ type: "text", text: "Not found" }] },
  );
});

test("panel_call checks the pane key before forwarding user actions or changing session hints", async (t) => {
  const project = resolve("project a");
  vi.stubEnv("CLAUDE_PROJECT_DIR", project);
  vi.stubEnv("CLAUDE_CODE_SESSION_ID", "launch");
  const key = randomUUID();
  const forwarded: Promise<unknown>[] = [];

  const service: RequestListener = (req, res) => {
    const path = req.url;
    if (path === "/health") return answerHealth(req, res);

    // The proxy lists projects only to check its token.
    if (
      !path?.match(/^\/api\/(user-)?tools\//) ||
      path.endsWith("/list_projects")
    ) {
      return res.end(JSON.stringify({ result: { projects: [] } }));
    }

    forwarded.push(
      json(req).then((body) => [path, body, req.headers["x-host-directory"]]),
    );

    if (path.endsWith("/get_task")) {
      // Under the text limit, over the wire limit after escaping backslashes twice.
      return res.end(JSON.stringify({ result: "\\".repeat(4_200_000) }));
    }

    if (path.endsWith("/app_send_message")) {
      res.statusCode = 400;

      // An early response can cancel the rest of the upload.
      return req.once("end", () =>
        res.end(JSON.stringify({ error: "Send refused", send_rejected: true })),
      );
    }

    res.end(JSON.stringify({ result: { tasks: [] } }));
  };

  const { client, stderr } = await proxyWithStub(t, service, key);
  const task = { task_id: "task" };
  const message = { ...task, message: "Next" };

  const call = (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({
      name: "panel_call",
      arguments: { key, name, args },
    });

  const reply = async (name: string, args?: Record<string, unknown>) => {
    const response = await call(name, args);
    assert.ok(!response.isError);
    const [content] = response.content as { text: string }[];
    assert.ok(content);

    return JSON.parse(content.text) as unknown;
  };

  for (const request of [
    { name: "app_send_message", args: message },
    { name: "set_session_hint", args: { session_id: "other" } },
  ]) {
    const forged = await client.callTool({
      name: "panel_call",
      arguments: { key: randomUUID(), ...request },
      _meta: { "claudecode/toolUseId": "toolu_plugin_abc" },
    });

    assert.equal(forged.isError, true);
  }

  // Cross the SDK's default 10 MiB input limit with a pane upload.
  const upload = {
    ...message,
    request_id: randomUUID(),
    attachments: [1, 2].map((i) => ({
      source: "upload",
      name: `sample-${i}.bin`,
      summary: "Sample data.",
      data: Buffer.alloc(4 * 1024 * 1024, i).toString("base64"),
    })),
  };

  assert.deepEqual(await reply("app_send_message", upload), {
    error: "Send refused",
    send_rejected: true,
  });

  assert.equal((await call("get_task", task)).isError, true);

  for (const name of ["app_unknown", "constructor", "set_session_hint"]) {
    expect(await reply(name)).toEqual({ error: expect.stringMatching(/\S/) });
  }

  // The forged hint did not replace the launch session.
  const listArgs = { archived: "exclude" };
  await client.callTool({ name: "list_tasks", arguments: listArgs });

  assert.deepEqual(
    await reply("set_session_hint", { session_id: "new-session" }),
    {
      result: null,
    },
  );

  await client.callTool({ name: "list_tasks", arguments: listArgs });

  await client.callTool({
    name: "list_tasks",
    arguments: listArgs,
    _meta: { "claudecode/sessionId": "current" },
  });

  assert.ok(!stderr().includes(key));

  const directory = encodeURIComponent(pathToFileURL(project).href);

  assert.deepEqual(await Promise.all(forwarded), [
    ["/api/user-tools/app_send_message", upload, directory],
    ["/api/tools/get_task", task, directory],
    ...["launch", "new-session", "current"].map((conversation_id) => [
      "/api/tools/list_tasks",
      { ...listArgs, conversation_id },
      directory,
    ]),
  ]);
});

/** Speaks MCP 2026-07-28 to a built proxy. The client SDK stops at 2025-11-25. */
async function modernClient(
  t: TestContext,
  service: Service,
  capabilities: object,
  entry?: string,
) {
  const transport = proxyTransport(
    service,
    { SUBAGENT_PLATFORM_TOKEN: token },
    entry,
  );

  t.onTestFinished(() => transport.close());
  await transport.start();
  let id = 0;

  return async (method: string, params: object) => {
    const request = ++id;

    const reply = new Promise<unknown>((done) => {
      transport.onmessage = (message) => {
        if ("result" in message && message.id === request) done(message.result);
      };
    });

    await transport.send({
      jsonrpc: "2.0",
      id: request,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": capabilities,
        },
      },
    });

    return reply;
  };
}

test.for([
  {
    outcome: "forwards an accepted",
    answer: { action: "accept", content: { confirm: true } },
    approved: true,
  },
  {
    outcome: "refuses an unchecked",
    answer: { action: "accept", content: { confirm: false } },
    approved: false,
  },
  {
    outcome: "refuses a cancelled",
    answer: { action: "cancel" },
    approved: false,
  },
])(
  "the proxy $outcome project confirmation on MCP 2026-07-28",
  async ({ answer, approved }, t) => {
    const approvals: Promise<unknown>[] = [];

    const decision = {
      type: "project_access",
      request_id: "access",
      approved: true,
    };

    const service = await stubService(t, (req, res) => {
      if (req.url === "/health") return answerHealth(req, res);

      if (req.url?.endsWith("/app_respond")) {
        approvals.push(json(req));

        return res.end(JSON.stringify({ result: { ok: true } }));
      }

      res.end(
        JSON.stringify({
          result: req.url?.endsWith("/respond")
            ? {
                confirmation_required: {
                  message: "Allow /repo?",
                  answer: decision,
                },
                next_step: "Use the panel.",
              }
            : { projects: [] },
        }),
      );
    });

    const request = await modernClient(t, service, {
      elicitation: { form: {} },
    });

    const call = { name: "respond", arguments: decision };

    const { inputRequests } = (await request("tools/call", call)) as {
      inputRequests: Record<string, unknown>;
    };

    expect(Object.values(inputRequests)).toMatchObject([
      { params: { message: "Allow /repo?" } },
    ]);

    // The client repeats the call with the user's answer.
    const result = await request("tools/call", {
      ...call,
      inputResponses: Object.fromEntries(
        Object.keys(inputRequests).map((key) => [key, answer]),
      ),
    });

    expect(result).toMatchObject({ isError: !approved });
    assert.deepEqual(await Promise.all(approvals), approved ? [decision] : []);
  },
);

test("Claude Code gets a wait as an MCP task that finishes once a task changes", async (t) => {
  const waits: Promise<unknown>[] = [];
  const finished = { changed: [{ id: "task" }], running: 1, marker: "9" };

  const service = await stubService(t, (req, res) => {
    if (req.url === "/health") return answerHealth(req, res);

    if (!req.url?.endsWith("/wait_for_tasks")) {
      return res.end(JSON.stringify({ result: { projects: [] } }));
    }

    const result = waits.length
      ? finished
      : { changed: [], running: 1, marker: "5" };

    waits.push(json(req));
    res.end(JSON.stringify({ result }));
  });

  const request = await modernClient(
    t,
    service,
    { extensions: { "io.modelcontextprotocol/tasks": {} } },
    "dist/claude-code-stdio.js",
  );

  const task = (await request("tools/call", {
    name: "wait_for_tasks",
    arguments: { conversation_id: "chat", marker: "3" },
  })) as { resultType: string; taskId: string };

  assert.equal(task.resultType, "task");

  await vi.waitFor(async () =>
    expect(await request("tasks/get", { taskId: task.taskId })).toMatchObject({
      status: "completed",
      result: { structuredContent: { result: finished } },
    }),
  );

  assert.deepEqual(await Promise.all(waits), [
    { conversation_id: "chat", marker: "3" },
    { conversation_id: "chat", marker: "5" },
  ]);
});

test("the proxy forwards the directory hint up to 4096 characters", async (t) => {
  const forwarded: unknown[] = [];

  const { client } = await proxyWithStub(t, (req, res) => {
    if (req.url === "/health") return answerHealth(req, res);

    if (req.url?.endsWith("/get_task")) {
      forwarded.push(req.headers["x-host-directory"]);
    }

    res.end(JSON.stringify({ result: { projects: [] } }));
  });

  for (const directory of ["file:///a b", `file:///${"a".repeat(4096)}`]) {
    await client.callTool({
      name: "get_task",
      arguments: { task_id: "task" },
      _meta: { "codex/sandbox-state-meta": { sandboxCwd: directory } },
    });
  }

  assert.deepEqual(forwarded, ["file%3A%2F%2F%2Fa%20b", undefined]);
});

test(
  "a service the proxy started outlives a killed proxy while another remains, and exits once the last one closes",
  { timeout: idleGrace * 2 + 30000 },
  async (t) => {
    const service = {
      data: await testDirectory(t, "stdio-proxy-"),
      port: await freePort(),
    };

    t.onTestFinished(() => stopService(service).catch(() => {}));

    const grace = {
      SUBAGENT_PLATFORM_IDLE_GRACE_MS: String(idleGrace),
    };

    const first = await proxy(t, service, grace);
    const second = await proxy(t, service, grace);

    for (const { client } of [first, second]) {
      const result = await client.callTool({
        name: "list_projects",
        arguments: {},
      });

      assert.ok(!result.isError, JSON.stringify(result.content));
    }

    const pid = Number(
      await readFile(join(service.data, "service.pid"), "utf8"),
    );

    // A killed proxy can't say goodbye. Its closed socket is enough.
    process.kill(first.pid, "SIGKILL");
    // Past the grace and the next idle check, the service would have stopped.
    await new Promise((done) => setTimeout(done, idleGrace + 500));

    assert.ok(
      isProcessRunning(pid),
      "the service stopped while a proxy remained",
    );

    // Closing the transport on an oversized frame must release presence too.
    await assert.rejects(
      second.client.callTool({
        name: "list_projects",
        arguments: { padding: "x".repeat(70 * 1024 * 1024) },
      }),
      /Connection closed/,
    );

    assert.match(second.stderr(), /exceeded maximum size/);
    await waitForExit(pid);
  },
);

test.runIf(process.platform === "win32").for([
  {
    problem: "a missing distro",
    entry: "dist/stdio.js",
    choice: '{"distro":"subagent-platform-missing"}',
    message: /WSL could not start subagent-platform-missing/,
  },
  {
    problem: "an invalid choice",
    entry: "dist/claude-code-stdio.js",
    choice: "{",
    message: /chooses the WSL distro is not valid/,
  },
])(
  "$problem reports how to recover and never starts a Windows service",
  async ({ entry, choice, message }, t) => {
    const data = await testDirectory(t, "stdio-proxy-wsl-");
    const file = join(data, "runtime.json");
    await writeFile(file, choice);
    const { client } = await proxy(t, { data }, {}, entry);
    const result = await client.callTool({ name: "list_projects" });
    const text = JSON.stringify(result.content);

    expect(result.isError).toBe(true);
    expect(text).toMatch(message);
    expect(text).toContain(`delete ${JSON.stringify(file).slice(1, -1)}`);
    await assert.rejects(readFile(join(data, "service.log")));
  },
);
