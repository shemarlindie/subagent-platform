import assert from "node:assert/strict";

import { McpUiHostStylesSchema } from "@modelcontextprotocol/ext-apps";
import { expect, onTestFinished, test, vi } from "vitest";

import { SendRejectedError } from "../../core/shared/tasks/conversation/send-errors.ts";
import { Controller } from "../app/state/controller.ts";
import type {
  HostState,
  Transport,
  TransportEvents,
} from "../app/state/types.ts";
import { hostUiState } from "../app/view-state.ts";
import { memoryStorage } from "../shared/utils/dom-test-harness.ts";
import { ConsoleTransport } from "./console.ts";
import { filterUnsupportedHostStyleVariables } from "./host-context-compat.ts";
import { HostTransport } from "./host.ts";

function callbacks() {
  const statuses: string[] = [];
  const scopes: unknown[] = [];
  const hosts: HostState[] = [];
  const revisions: string[] = [];
  let logins = 0;
  let teardowns = 0;

  const events: TransportEvents = {
    scope: (scope) => {
      scopes.push(scope);
    },
    host: (host) => {
      hosts.push(host);
    },
    login: () => {
      logins++;
    },
    teardown: () => {
      teardowns++;
    },
    status: (status) => {
      statuses.push(status);
    },
    draft() {},
    revision: (value) => {
      revisions.push(value);
    },
  };

  return {
    events,
    statuses,
    scopes,
    hosts,
    revisions,
    counts: () => ({ logins, teardowns }),
  };
}

class FakeStream {
  readonly CLOSED = 2;
  readyState = 0;
  onopen?: () => void;
  onerror?: () => void;
  change?: (event: { data: string }) => void;
  closes = 0;
  addEventListener(name: string, listener: (event: { data: string }) => void) {
    assert.ok(name === "change" || name === "delta", name);
    if (name === "change") this.change = listener;
  }

  close() {
    this.closes++;
  }
}

function setupConsole(request: typeof fetch) {
  const transport = new ConsoleTransport("", request);
  onTestFinished(() => transport.dispose());

  return transport;
}

test("console requests use browser credentials and required headers for tools and login", async () => {
  const calls: { url: string; options: RequestInit }[] = [];

  const request = (async (
    url: string | URL | Request,
    options: RequestInit,
  ) => {
    const href =
      typeof url === "string" || url instanceof URL ? String(url) : url.url;

    calls.push({ url: href, options });

    return Response.json({ result: { ok: true } });
  }) as typeof fetch;

  const transport = new ConsoleTransport("https://console.example", request);
  const { events } = callbacks();
  await transport.connect(events);

  assert.deepEqual(
    await transport.tool("app_list_tasks", { conversation_id: null }),
    { ok: true },
  );

  await transport.login("local-token");

  assert.deepEqual(
    calls.map((call) => call.url),
    [
      "https://console.example/api/tools/app_list_tasks",
      "https://console.example/api/login",
    ],
  );

  for (const { options } of calls) {
    assert.equal(options.credentials, "include");
    assert.equal(options.method, "POST");

    assert.deepEqual(options.headers, {
      "Content-Type": "application/json",
      "X-Subagent-Platform": "1",
    });
  }

  const [toolCall, loginCall] = calls;
  assert.ok(toolCall && loginCall);

  assert.deepEqual(JSON.parse(toolCall.options.body as string), {
    conversation_id: null,
  });

  assert.deepEqual(JSON.parse(loginCall.options.body as string), {
    token: "local-token",
  });

  transport.dispose();
  await assert.rejects(transport.tool("app_list_tasks"), /closed/);
  assert.equal(calls.length, 2);
});

test("console authentication failure requests login, rejects sends, and server failures retain their message", async () => {
  let response = new Response(null, { status: 401 });

  const transport = setupConsole(async () => response);

  const observed = callbacks();
  await transport.connect(observed.events);

  // Nothing ran, so a send's failure is a confirmed rejection.
  const failure = await transport
    .tool("send_message")
    .catch((error: unknown) => error);

  expect(failure).toBeInstanceOf(SendRejectedError);
  expect(failure).toHaveProperty("message", "Connect the console to continue.");
  assert.equal(observed.counts().logins, 1);

  response = Response.json({ error: "Invalid console token" }, { status: 401 });
  await assert.rejects(transport.login("invalid"), /Invalid console token/);
  assert.equal(observed.counts().logins, 1);

  response = Response.json({ error: "Project unavailable" }, { status: 500 });

  await assert.rejects(transport.tool("list_projects"), /Project unavailable/);
});

async function expectSendFailure(transport: Transport, rejected: boolean) {
  const failure = await transport
    .tool("send_message")
    .catch((error: unknown) => error);

  expect(failure).toBeInstanceOf(Error);
  expect(failure).toHaveProperty("message", "Delivery failed");
  expect(failure instanceof SendRejectedError).toBe(rejected);
}

test.each([undefined, true])(
  "console only marks explicit send rejection (%s)",
  async (sendRejected) => {
    const transport = setupConsole(async () =>
      Response.json(
        { error: "Delivery failed", send_rejected: sendRejected },
        { status: 500 },
      ),
    );

    await expectSendFailure(transport, sendRejected === true);
  },
);

test("the console replaces only closed streams and stops on disposal", async () => {
  const pending = Promise.withResolvers<Response>();
  const streams: FakeStream[] = [];
  const urls: string[] = [];

  const transport = new ConsoleTransport(
    "https://console.example",
    async (url) =>
      typeof url === "string" && url.endsWith("/send_message")
        ? pending.promise
        : new Response(null, { status: 401 }),
    (url) => {
      urls.push(url);
      const stream = new FakeStream();
      streams.push(stream);

      return stream as unknown as EventSource;
    },
  );

  const observed = callbacks();
  await transport.connect(observed.events);
  transport.watch();
  assert.deepEqual(urls, ["https://console.example/api/events"]);
  const [first] = streams;
  assert.ok(first);
  first.onopen?.();
  first.change?.({ data: "boot:1" });
  first.onerror?.();
  assert.deepEqual(observed.statuses, ["Connected", "Reconnecting…"]);

  // A transient error leaves EventSource retrying on the same stream.
  transport.watch();
  assert.equal(streams.length, 1);
  assert.equal(first.closes, 0);

  const send = transport.tool("send_message");

  await assert.rejects(
    transport.tool("get_panel_context"),
    /Connect the console/,
  );

  assert.equal(first.closes, 1);
  transport.watch();
  const [, second] = streams;
  assert.ok(second);
  second.change?.({ data: "boot:2" });
  assert.deepEqual(observed.revisions, ["boot:1", "boot:2"]);

  // A late rejection still rejects the send, but it belongs to the old session.
  pending.resolve(new Response(null, { status: 401 }));
  await assert.rejects(send, SendRejectedError);
  assert.equal(second.closes, 0);
  assert.equal(observed.counts().logins, 1);

  second.readyState = second.CLOSED;
  transport.watch();
  transport.dispose();
  assert.equal(streams[2]?.closes, 1);
  transport.watch();
  assert.equal(streams.length, 3);
});

function setupHost() {
  const calls: unknown[] = [];
  const toolOptions: unknown[] = [];
  let response: unknown = { structuredContent: { result: ["task"] } };

  const app = {
    ontoolresult: undefined as any,
    onhostcontextchanged: undefined as any,
    onteardown: undefined as any,
    setNotificationHandler: () => {},
    // Tests dispatch app events through their on* slots.
    addEventListener: (
      event: "toolresult" | "hostcontextchanged",
      handler: any,
    ) => {
      app[`on${event}`] = handler;
    },
    connect: async () => {},
    getHostCapabilities: () => ({
      serverTools: {},
      message: { text: true },
      updateModelContext: { structuredContent: true },
    }),
    getHostContext: () => ({
      displayMode: "inline",
      availableDisplayModes: ["inline", "fullscreen"],
    }),
    callServerTool: async (args: unknown, options?: unknown) => {
      calls.push(args);
      toolOptions.push(options);

      return response;
    },
    sendMessage: async (args: unknown) => {
      calls.push(args);

      return {};
    },
    updateModelContext: async (args: unknown) => {
      calls.push(args);
    },
    requestDisplayMode: async (args: unknown) => {
      calls.push(args);
    },
    openLink: async (args: { url: string }) => {
      calls.push(args);

      return { isError: args.url.includes("blocked") };
    },
  };

  const transport = new HostTransport(app as any);
  onTestFinished(() => transport.dispose());

  return {
    transport,
    app,
    calls,
    toolOptions,
    respond: (value: unknown) => {
      response = value;
    },
  };
}

test("host style filtering ignores new keys in initialization and context updates", () => {
  const initialize = filterUnsupportedHostStyleVariables({
    jsonrpc: "2.0",
    id: 1,
    result: {
      hostContext: {
        styles: {
          variables: {
            "--color-text-primary": "rgb(26, 28, 31)",
            "--safe-area-inset-top": "0px",
            "--future-host-token": "future value",
          },
        },
      },
    },
  }) as unknown as {
    result: { hostContext: { styles: { variables: Record<string, string> } } };
  };

  assert.deepEqual(initialize.result.hostContext.styles.variables, {
    "--color-text-primary": "rgb(26, 28, 31)",
  });

  assert.equal(
    McpUiHostStylesSchema.safeParse({
      variables: initialize.result.hostContext.styles.variables,
    }).success,
    true,
  );

  const update = filterUnsupportedHostStyleVariables({
    jsonrpc: "2.0",
    method: "ui/notifications/host-context-changed",
    params: {
      styles: {
        variables: {
          "--safe-area-inset-bottom": "0px",
          "--future-host-token": "future value",
        },
      },
    },
  }) as unknown as {
    params: { styles: { variables: Record<string, string> } };
  };

  assert.deepEqual(update.params.styles.variables, {});
});

test("host folder browsing allows native interaction time while ordinary tools use default timeout", async () => {
  const { transport, calls, toolOptions, respond } = setupHost();
  respond({ structuredContent: { result: { repository: null } } });

  assert.deepEqual(await transport.tool("app_browse_project"), {
    repository: null,
  });

  assert.deepEqual(calls[0], {
    name: "app_browse_project",
    arguments: {},
  });

  assert.deepEqual(toolOptions[0], { timeout: 150000 });
  await transport.tool("list_projects");

  await transport.tool("app_register_project", {
    repository: "/repo/new",
  });

  assert.deepEqual(toolOptions.slice(1), [undefined, undefined]);
});

test("host saves a file only when it offers downloads, and reports a refusal", async () => {
  const { transport, app } = setupHost();

  const file = new File(['{"é":1}'], "my settings.json", {
    type: "application/json",
  });

  assert.equal(await transport.saveFile(file), "unsupported");

  const downloads: unknown[] = [];
  let isError = false;

  Object.assign(app, {
    getHostCapabilities: () => ({ serverTools: {}, downloadFile: {} }),
    downloadFile: async (params: unknown) => {
      downloads.push(params);

      return { isError };
    },
  });

  assert.equal(await transport.saveFile(file), "saved");

  assert.deepEqual(downloads, [
    {
      contents: [
        {
          type: "resource",
          resource: {
            uri: "file:///my%20settings.json",
            mimeType: "application/json",
            blob: Buffer.from('{"é":1}').toString("base64"),
          },
        },
      ],
    },
  ]);

  isError = true;
  assert.equal(await transport.saveFile(file), "declined");
});

test("host opens files only when it advertises openai/files", async () => {
  const { transport, app } = setupHost();
  const requests: unknown[] = [];

  Object.assign(app, {
    request: async (request: unknown) => {
      requests.push(request);

      return {};
    },
  });

  const observed = callbacks();
  await transport.connect(observed.events);
  assert.equal(observed.hosts.at(-1)?.canOpenFiles, false);
  await assert.rejects(transport.openFile("/a.pdf"), /can't open files/);

  const capabilities = app.getHostCapabilities();

  app.getHostCapabilities = () => ({
    ...capabilities,
    experimental: { "openai/files": {} },
  });

  app.onhostcontextchanged();
  assert.equal(observed.hosts.at(-1)?.canOpenFiles, true);
  await transport.openFile("/a.pdf");

  assert.deepEqual(requests, [
    { method: "openai/files/open", params: { path: "/a.pdf" } },
  ]);
});

test("host opens links through the host and reports a refusal", async () => {
  const { transport, calls } = setupHost();

  await transport.openLink("https://example.com/");
  assert.deepEqual(calls, [{ url: "https://example.com/" }]);

  await assert.rejects(
    transport.openLink("https://blocked.example.com/"),
    /declined to open the link/,
  );
});

test("host returns output schema results as sent and unwraps other tools", async () => {
  const { transport, app, calls, respond } = setupHost();
  const observed = callbacks();
  await transport.connect(observed.events);

  assert.deepEqual(observed.hosts, [
    {
      displayMode: "inline",
      canExpand: true,
      canSend: true,
      canShare: true,
      canOpenFiles: false,
    },
  ]);

  assert.deepEqual(
    await transport.tool("app_list_tasks", { conversation_id: null }),
    ["task"],
  );

  assert.deepEqual(calls[0], {
    name: "app_list_tasks",
    arguments: { conversation_id: null },
  });

  const settings = { values: { max_cost_usd: 0.5 } };
  respond({ structuredContent: settings });
  assert.deepEqual(await transport.tool("get_settings"), settings);

  assert.deepEqual(
    await transport.tool("set_agent_settings", { max_cost_usd: 0.5 }),
    settings,
  );

  const saved = { path: "/home/person/settings.json" };
  respond({ structuredContent: saved });
  assert.deepEqual(await transport.tool("app_save_settings_file"), saved);

  app.ontoolresult({
    structuredContent: { panel_scope: { conversation_id: null } },
  });

  assert.deepEqual(observed.scopes, [
    { panel_scope: { conversation_id: null } },
  ]);
});

test("host forwards locale and time zone on connect and context changes", async () => {
  const { transport, app } = setupHost();
  let preferences = {
    locale: "en-US",
    timeZone: "America/Los_Angeles",
  };

  app.getHostContext = () => ({
    displayMode: "inline",
    availableDisplayModes: ["inline", "fullscreen"],
    ...preferences,
  });

  const observed = callbacks();
  await transport.connect(observed.events);

  assert.deepEqual(observed.hosts, [
    {
      ...preferences,
      displayMode: "inline",
      canExpand: true,
      canSend: true,
      canShare: true,
      canOpenFiles: false,
    },
  ]);

  preferences = { locale: "ja-JP", timeZone: "Asia/Tokyo" };
  app.onhostcontextchanged();

  assert.deepEqual(observed.hosts.at(-1), {
    ...observed.hosts[0],
    ...preferences,
  });

  assert.equal(observed.hosts.length, 2);
});

test("host tool errors and missing structured output surface meaningful failures", async () => {
  const { transport, respond } = setupHost();

  respond({
    isError: true,
    content: [
      { type: "text", text: "Repository missing" },
      { type: "image" },
      { type: "text", text: "Register it first" },
    ],
  });

  await assert.rejects(
    transport.tool("list_projects"),
    /Repository missing[\s\S]*Register it first/,
  );

  respond({ isError: true, content: [] });
  await assert.rejects(transport.tool("list_projects"), /tool failed/);
  respond({ content: [{ type: "text", text: "unstructured" }] });

  await assert.rejects(transport.tool("app_list_tasks"), /no structured data/);
});

test.each([undefined, true])(
  "host only marks explicit send rejection (%s)",
  async (sendRejected) => {
    const { transport, respond } = setupHost();

    respond({
      isError: true,
      content: [{ type: "text", text: "Delivery failed" }],
      ...(sendRejected === undefined
        ? {}
        : { _meta: { send_rejected: sendRejected } }),
    });

    await expectSendFailure(transport, sendRejected === true);
  },
);

test("host sends messages, shares selection context and requests fullscreen", async () => {
  const { transport, app, calls } = setupHost();
  await transport.send("Review the result");
  await transport.share({ selected_task: "task-a" });
  await transport.expand();

  assert.deepEqual(calls, [
    { role: "user", content: [{ type: "text", text: "Review the result" }] },
    { structuredContent: { selected_task: "task-a" } },
    { mode: "fullscreen" },
  ]);

  app.sendMessage = async () => ({ isError: true });
  await assert.rejects(transport.send("message"), /host declined delivery/);
});

test("host teardown suppresses subsequent scope delivery and tools", async () => {
  const { transport, app, calls } = setupHost();
  const observed = callbacks();
  await transport.connect(observed.events);
  assert.deepEqual(await app.onteardown(), {});
  assert.equal(observed.counts().teardowns, 1);

  app.ontoolresult({
    structuredContent: { panel_scope: { conversation_id: "late-chat" } },
  });

  assert.deepEqual(observed.scopes, []);
  await assert.rejects(transport.tool("app_list_tasks"), /closed/);
  assert.deepEqual(calls, []);
});

test("host teardown during connect does not query host capabilities afterward", async () => {
  const { transport, app } = setupHost();
  const gate = Promise.withResolvers<void>();
  app.connect = () => gate.promise;

  app.getHostCapabilities = () => {
    throw new Error("Host already closed");
  };

  const observed = callbacks();
  const connecting = transport.connect(observed.events);
  await app.onteardown();
  gate.resolve();
  await connecting;
  assert.equal(observed.counts().teardowns, 1);
  assert.deepEqual(observed.hosts, []);
});

test("host routes user actions through app-only aliases and preserves settings envelopes", async () => {
  const { transport, calls, respond } = setupHost();

  const taskArgs = {
    description: "Review changes",
    approval_mode: "parent_agent",
  };

  const task = { id: "created", approval_mode: "parent_agent" };

  respond({
    structuredContent: {
      result: task,
      panel_scope: { conversation_id: null },
    },
  });

  assert.deepEqual(await transport.tool("start_task", taskArgs), task);

  const decision = {
    type: "permission",
    task_id: "created",
    request_id: "request",
    approved: true,
    message: "Proceed",
  };

  respond({
    structuredContent: { result: { id: "created", status: "running" } },
  });

  assert.deepEqual(await transport.tool("respond", decision), {
    id: "created",
    status: "running",
  });

  const settingsArgs = {
    set: { approvals: { execution_mode: "parent_agent" } },
  };

  const settings = {
    values: { approvals: { execution_mode: "parent_agent" } },
    schema: { type: "object" },
    sections: [],
  };

  respond({ structuredContent: settings });

  assert.deepEqual(
    await transport.tool("update_settings", settingsArgs),
    settings,
  );

  assert.deepEqual(calls, [
    { name: "app_start_task", arguments: taskArgs },
    { name: "app_respond", arguments: decision },
    { name: "app_update_settings", arguments: settingsArgs },
  ]);
});

for (const channel of ["console", "host"] as const) {
  test(`${channel} measures event decoding once and leaves other results outside that phase`, async () => {
    const timing = vi.fn();
    const observed = callbacks();
    const host = channel === "host" ? setupHost() : undefined;
    let result: unknown;

    const transport =
      host?.transport ?? setupConsole(async () => Response.json({ result }));

    await transport.connect({ ...observed.events, timing });

    const respond = (value: unknown) => {
      result = value;
      host?.respond({ structuredContent: { result: value } });
    };

    const event = {
      id: 1,
      task_id: "a",
      type: "fixture.activity",
      timestamp: "",
      data: { marker: true },
    };

    const view = { built_at: 0, projects: [], list: { tasks: [] } };

    respond({
      revision: "boot:1",
      view: { ...view, activity: { events: [event] } },
    });

    const clock = vi
      .spyOn(performance, "now")
      .mockReturnValueOnce(10)
      .mockReturnValueOnce(17);

    await transport.tool("app_wait_for_updates");

    expect(timing).toHaveBeenCalledExactlyOnceWith("view", "decode", 7, {
      rows: 1,
      outcome: "success",
    });

    clock.mockRestore();

    respond({ revision: "boot:1", view });
    await transport.tool("app_wait_for_updates");
    respond({ recorded: 1 });
    await transport.tool("app_record_timing");
    expect(timing).toHaveBeenCalledOnce();

    respond({ events: [{ id: "invalid" }] });

    await expect(transport.tool("app_get_turn_activity")).rejects.toThrow(
      "invalid event envelope",
    );

    expect(timing).toHaveBeenLastCalledWith(
      "activity_turn",
      "decode",
      expect.any(Number),
      { rows: 0, outcome: "error" },
    );
  });
}

test("failed cleanup clears only confirmed drafts, including unopened tasks", async () => {
  const { transport, respond } = setupHost();

  const storage = memoryStorage();
  const host = { localStorage: storage, sessionStorage: storage };
  const state = hostUiState(host);
  const drafts = state.composerDrafts;
  drafts?.write("task", "unopened", "Unsent");
  drafts?.write("task", "kept", "Keep");

  const controller = new Controller(transport, undefined, state);

  onTestFinished(() => controller.dispose());
  controller.session.update("task", "open", { composerDraft: "Pending" });

  const remove = () =>
    controller.tool("app_delete_tasks", {
      task_ids: ["open", "unopened", "kept"],
    });

  const failure = {
    isError: true,
    content: [{ type: "text", text: "Cleanup failed" }],
  };

  respond(failure);
  await expect(remove()).rejects.toThrow("Cleanup failed");
  expect(controller.session.get("task", "open").composerDraft).toBe("Pending");
  expect(drafts?.read("task", "unopened")).toBe("Unsent");

  respond({ ...failure, _meta: { deleted_task_ids: ["open", "unopened"] } });
  await expect(remove()).rejects.toThrow("Cleanup failed");
  expect(controller.session.get("task", "open").composerDraft).toBe("");
  const restored = hostUiState(host).composerDrafts;
  expect(restored?.read("task", "open")).toBe("");
  expect(restored?.read("task", "unopened")).toBe("");
  expect(restored?.read("task", "kept")).toBe("Keep");
});
