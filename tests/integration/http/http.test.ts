import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  ElicitRequestSchema,
  type ElicitResult,
} from "@modelcontextprotocol/sdk/types.js";
import { beforeEach, describe, test, vi, type TestContext } from "vitest";

import { fixtureProvider } from "../../../dev/service/fixture-provider-test-helpers.ts";
import { Projects } from "../../../src/core/service/features/projects/projects.ts";
import { Control } from "../../../src/core/service/features/tasks/runtime/control.ts";
import { Store } from "../../../src/core/service/features/tasks/storage/store.ts";
import { Workspaces } from "../../../src/core/service/features/workspaces/workspace.ts";
import { serverInstructions } from "../../../src/core/service/platform/host/instructions.ts";
import { Auth } from "../../../src/core/service/platform/server/auth.ts";
import {
  challengeHeader,
  healthProof,
  provesToken,
} from "../../../src/core/service/platform/service/health-proof.ts";
import { taskDeletionPreviewSchema } from "../../../src/core/shared/tasks/deletion-contract.generated.ts";
import { now } from "../../../src/core/shared/time.ts";
import { testDirectory } from "../../support/helpers.ts";
import { proxy } from "../../support/stdio.ts";
import { testTask } from "../../support/task.ts";
import { until } from "../../support/until.ts";
import {
  httpFixture,
  mcpResponseJson,
  panel,
  serveBuiltPanel,
  sessionCookie,
} from "./http-test-harness.ts";

describe("HTTP auth, CSRF, origin checks, MCP tools and UI resource metadata", () => {
  let fixture: Awaited<ReturnType<typeof httpFixture>>;

  beforeEach(async (t) => {
    fixture = await httpFixture(t);
  });

  test("auth, CSRF and origin checks", async () => {
    const { post } = fixture;
    assert.equal((await post("/api/tools/list_tasks", {})).status, 401);
    assert.equal((await post("/api/login", { token: "wrong" })).status, 401);

    assert.equal(
      (
        await post(
          "/api/login",
          { token: "private-token" },
          { Origin: "https://evil.invalid" },
        )
      ).status,
      403,
    );

    const login = await post("/api/login", { token: "private-token" });
    const cookie = sessionCookie(login);
    assert.match(login.headers.get("set-cookie") ?? "", /HttpOnly/);

    assert.equal(
      (await post("/api/tools/list_tasks", {}, { Cookie: cookie })).status,
      403,
    );

    const headers = {
      Cookie: `other_ac_session=other; ${cookie}`,
      "X-Subagent-Platform": "1",
    };

    const list = () => post("/api/tools/list_tasks", {}, headers);
    assert.equal((await list()).status, 200);
    assert.equal((await post("/api/logout", {}, headers)).status, 200);
    assert.equal((await list()).status, 401);
  });

  test("health proves the admin token for a valid challenge only", async () => {
    const { base } = fixture;
    const challenge = "c".repeat(43);

    const health = (headers: Record<string, string> = {}) =>
      fetch(`${base}/health`, { headers }).then((r) => r.json());

    const proven = await health({ [challengeHeader]: challenge });
    assert.equal(proven.proof, healthProof("private-token", challenge));
    assert.ok(provesToken("private-token", challenge, proven.proof));
    assert.ok(!provesToken("other-token", challenge, proven.proof));
    assert.equal((await health()).proof, undefined);

    assert.equal(
      (await health({ [challengeHeader]: "short" })).proof,
      undefined,
    );
  });

  test("MCP tools and UI resource metadata", async () => {
    const { client, tools, opener, readUi, base, post } = fixture;
    const ui = await readUi();

    assert.equal(client.getServerVersion()?.name, "subx");

    assert.equal(client.getInstructions(), serverInstructions);

    assert.deepEqual(
      client.getServerCapabilities()?.experimental?.[
        "codex/sandbox-state-meta"
      ],
      {},
    );

    // Settings live in the panel only; hosts get no native settings capability.
    assert.equal(
      client.getServerCapabilities()?.experimental?.["openai/settings"],
      undefined,
    );

    assert.ok(tools.tools.some((t) => t.name === "start_task"));

    const mentionTool = tools.tools.find(
      (tool) => tool.name === "app_search_mentions",
    );

    assert.equal(mentionTool, undefined);

    const directMentionSearch = await post(
      "/api/user-tools/app_search_mentions",
      { query: "claude" },
      {
        Authorization: "Bearer private-token",
        "X-Subagent-Platform": "1",
      },
    );

    assert.equal(directMentionSearch.status, 400);

    assert.deepEqual(await directMentionSearch.json(), {
      error: "Unknown user tool",
    });

    await assert.rejects(
      client.callTool({
        name: "app_search_mentions",
        arguments: { query: "claude" },
      }),
      /Tool app_search_mentions not found/,
    );

    assert.ok(tools.tools.some((t) => t.name === "open_subagent_platform"));

    const workers = await client.callTool({
      name: "list_workers",
      arguments: {},
    });

    assert.equal(workers.isError, undefined);

    assert.equal(opener.title, "Delegated Work");

    for (const name of ["open_subagent_platform", "app_wait_for_updates"]) {
      assert.equal(
        tools.tools.find((tool) => tool.name === name)?.annotations
          ?.readOnlyHint,
        true,
        name,
      );
    }

    const panelUri = (opener._meta as any).ui.resourceUri;
    assert.equal(panelUri, "ui://subagent-platform/app-v14");

    const resources = await client.listResources();

    assert.ok(
      resources.resources.some(
        (resource) =>
          resource.name === "Delegated Work" && resource.uri === panelUri,
      ),
    );

    assert.equal(
      resources.resources.some(
        (resource) => resource.uri === "subagent-platform://providers/claude",
      ),
      false,
    );

    await assert.rejects(
      client.readResource({
        uri: "subagent-platform://providers/claude",
      }),
    );

    assert.deepEqual(opener._meta?.["openai/ui"], {
      entrypoints: [{ type: "thread" }],
    });

    const [uiContent] = ui.contents;

    assert.ok(uiContent);

    assert.equal(uiContent.uri, panelUri);
    assert.equal(uiContent.mimeType, "text/html;profile=mcp-app");
    assert.ok("text" in uiContent);

    assert.deepEqual((uiContent as any)._meta["openai/ui"], {
      availableDisplayModes: ["inline", "fullscreen"],
      preferredDisplayMode: "inline",
    });

    const starter = tools.tools.find((tool) => tool.name === "start_task");
    assert.ok(starter);

    assert.deepEqual(starter._meta?.ui, {
      resourceUri: uiContent.uri,
      visibility: ["model", "app"],
    });

    assert.equal(starter._meta?.["openai/ui"], undefined);

    assert.match(uiContent.text, /<title>Delegated Work<\/title>/);
    const standalone = await fetch(base + "/");
    assert.equal(standalone.status, 200);
    const csp = standalone.headers.get("content-security-policy") ?? "";
    assert.match(csp, /img-src data:;/);
    assert.match(csp, /connect-src 'self' http:\/\/127\.0\.0\.1:17317;/);
    assert.match(csp, /frame-ancestors 'none'/);

    const standaloneHtml = await standalone.text();
    assert.match(standaloneHtml, /<title>Delegated Work<\/title>/);

    assert.ok(
      standaloneHtml.includes(
        'window.SUBAGENT_PLATFORM_ORIGIN = "http://127.0.0.1:17317"',
      ),
    );

    // Environment detection must retain its sentinel after the template is injected.
    assert.equal(standaloneHtml.split("__API_ORIGIN__").length - 1, 1);
    assert.equal(uiContent.text.split("__API_ORIGIN__").length - 1, 2);

    assert.deepEqual((uiContent as any)._meta.ui.csp, {
      connectDomains: [],
      resourceDomains: [],
    });

    assert.deepEqual((uiContent as any)._meta["openai/widgetCSP"], {
      connect_domains: [],
      resource_domains: [],
    });

    assert.deepEqual(
      (tools.tools.find((t) => t.name === "list_tasks")?._meta as any)?.ui
        .visibility,
      ["model", "app"],
    );
  });

  async function checkPanelScope(client: typeof fixture.client) {
    const { dir, globalOpener, ambientMeta, checkSelectedTaskContext } =
      fixture;

    const open = await client.callTool({
      name: "open_subagent_platform",
      arguments: {},
    });

    assert.deepEqual(panel(open).panel_scope, {
      conversation_id: null,
    });

    const globalOpen = await client.callTool({
      name: globalOpener.name,
      arguments: {},
      _meta: ambientMeta,
    });

    assert.equal(globalOpen.isError, undefined);

    assert.deepEqual(panel(globalOpen).panel_scope, {
      conversation_id: null,
    });

    const globalContext = await client.callTool({
      name: "get_panel_context",
      arguments: { conversation_id: null },
      _meta: ambientMeta,
    });

    assert.deepEqual(panel(globalContext).result, {
      panel_scope: { conversation_id: null },
    });

    await checkSelectedTaskContext(client);

    const nativeOpen = await client.callTool({
      name: "open_subagent_platform",
      arguments: {},
      _meta: { "openai/session": "conversation-a" },
    });

    assert.deepEqual(panel(nativeOpen).panel_scope, {
      conversation_id: "conversation-a",
      repository: dir,
      revision: "HEAD",
    });

    const nativeTasks = await client.callTool({
      name: "list_tasks",
      arguments: {},
      _meta: { "openai/session": "conversation-a" },
    });

    assert.deepEqual(
      (panel(nativeTasks).result as { id: string }[]).map((task) => task.id),
      ["current-thread"],
    );

    const explicitTasks = await client.callTool({
      name: "list_tasks",
      arguments: { conversation_id: "conversation-b" },
      _meta: { "openai/session": "conversation-a" },
    });

    assert.deepEqual(
      (panel(explicitTasks).result as { id: string }[]).map((task) => task.id),
      ["other-thread"],
    );

    const fromDirectory = await client.callTool({
      name: "open_subagent_platform",
      arguments: { conversation_id: "first-use" },
      _meta: {
        "codex/sandbox-state-meta": { sandboxCwd: pathToFileURL(dir).href },
      },
    });

    assert.deepEqual(panel(fromDirectory).panel_scope, {
      conversation_id: "first-use",
      repository: dir,
      revision: "HEAD",
    });

    // The launch target and the chat's work can be in different projects.
    const scopedOpen = await client.callTool({
      name: "open_subagent_platform",
      arguments: { conversation_id: "conversation-c", repository: dir },
    });

    assert.deepEqual(panel(scopedOpen).panel_scope, {
      conversation_id: "conversation-c",
      repository: dir,
      revision: "HEAD",
    });

    assert.equal(panel(scopedOpen).conversation_id, "conversation-c");

    return { open, globalOpen, nativeOpen, scopedOpen };
  }

  test("HTTP panel scope and opening data follow explicit and host context", async () => {
    const { client, opener, globalOpener } = fixture;

    const { open, globalOpen, nativeOpen, scopedOpen } =
      await checkPanelScope(client);

    // Opening data lists the newest task and counts the read completed rest.
    const opened = (result: typeof open) => ({
      tasks: (panel(result).tasks as { id: string }[]).map((task) => task.id),
      counted: Object.values(
        panel(result).read_completed as Record<string, number>,
      ).reduce((total, count) => total + count, 0),
    });

    assert.deepEqual(opened(open), { tasks: ["unscoped"], counted: 3 });

    assert.deepEqual(globalOpener._meta?.ui, {
      resourceUri: (opener._meta as any).ui.resourceUri,
      visibility: ["app"],
    });

    assert.deepEqual(globalOpener._meta?.["openai/ui"], {
      entrypoints: [{ type: "global" }],
    });

    assert.deepEqual(globalOpener.inputSchema.properties, {});
    assert.equal(globalOpener.inputSchema.additionalProperties, false);
    assert.deepEqual(globalOpener.outputSchema, opener.outputSchema);

    assert.deepEqual(opened(globalOpen), { tasks: ["unscoped"], counted: 3 });

    assert.deepEqual(opened(nativeOpen), {
      tasks: ["current-thread"],
      counted: 0,
    });

    assert.deepEqual(opened(scopedOpen), {
      tasks: ["other-project"],
      counted: 0,
    });

    assert.equal(scopedOpen._meta?.conversation_id, "conversation-c");
    assert.equal(open._meta?.bootstrap, undefined);
    assert.equal(open._meta?.origin, undefined);
  });

  test("task start returns its panel selection and global scope", async () => {
    const { client, checkGlobalCreation, dir } = fixture;

    const started = await client.callTool({
      name: "start_task",
      arguments: {
        description: "Review [input]",
        provider: "fixture",
        repository: dir,
      },
      _meta: { threadId: "http-start" },
    });

    assert.equal(started.isError, undefined);
    const startedTask = panel(started).result as { id: string };

    assert.deepEqual(panel(started).panel_scope, {
      conversation_id: "http-start",
      repository: dir,
      revision: "HEAD",
    });

    assert.deepEqual(panel(started).panel_selection, {
      task_id: startedTask.id,
      tab: "chat",
    });

    assert.deepEqual(panel(started).tasks, [panel(started).result]);
    await checkGlobalCreation(client);
  });

  // Codex cuts instructions and descriptions at 1,000 bytes, and silently hides
  // tools over 8,000 bytes each or 64,000 in total. It repeats the instructions
  // on every tool. The limits here are lower, to catch growth early and leave
  // room for other Agent Plugins, which share the total. Until a model searches for our
  // tools, Codex shows it only the first 250 characters of the first line. Its
  // limits are constants in codex-rs: core/src/mcp_tool_exposure.rs,
  // core/src/tools/handlers/mcp.rs, tools/src/mcp_tool.rs and
  // core/src/context/world_state/tools.rs.
  test("agent tools stay well under Codex's size limits", () => {
    const bytes = (text: string) => Buffer.byteLength(text);

    const limit = (name: string, size: number, max: number) =>
      assert.ok(size <= max, `${name}: ${size} bytes, over our ${max}`);

    limit("instructions", bytes(serverInstructions), 500);
    const [firstLine = ""] = serverInstructions.split("\n");
    limit("first line", bytes(firstLine), 250);

    const sizes = fixture.tools.tools
      .filter(({ _meta }) => {
        const ui = _meta?.ui as { visibility?: string[] } | undefined;

        return ui?.visibility?.includes("model") ?? true;
      })
      .map(({ name, description = "", inputSchema: parameters }) => {
        limit(`${name} description`, bytes(description), 700);

        const size = bytes(
          JSON.stringify({
            type: "namespace",
            name: "mcp__subx",
            description: serverInstructions,
            tools: [
              {
                type: "function",
                name,
                description,
                strict: false,
                parameters,
              },
            ],
          }),
        );

        limit(name, size, 7_000);

        return size;
      });

    const total = sizes.reduce((sum, size) => sum + size, 0);
    limit("all tools", total, 56_000);
  });

  test("a Claude Code proxy hides pane tools and starts tasks in its session's project", async (t) => {
    const { dir } = fixture;

    const { client: claude } = await proxy(
      t,
      { data: dir },
      {
        ...fixture.proxyEnv,
        CLAUDE_PROJECT_DIR: dir,
        CLAUDE_CODE_SESSION_ID: "claude-session",
        SUBX_PANE_VERIFIER: "",
      },
      "dist/claude-code-stdio.js",
    );

    // Without the mod's verifier, only ordinary delegation tools are present.
    const { tools } = await claude.listTools();
    assert.ok(!tools.some(({ name }) => /^(app|open)_|panel/.test(name)));

    const started = await claude.callTool({
      name: "start_task",
      arguments: { description: "From Claude Code", provider: "fixture" },
    });

    const { repository, conversation_id } = panel(started).result as {
      repository: string;
      conversation_id: string;
    };

    assert.deepEqual(
      { repository, conversation_id },
      { repository: dir, conversation_id: "claude-session" },
    );
  });

  test("stdio preserves HTTP metadata, scope and task creation behavior", async (t) => {
    const { tools, opener, readUi, checkGlobalCreation, dir } = fixture;

    const ui = await readUi();

    const { client: stdio } = await proxy(
      t,
      { data: dir },
      { ...fixture.proxyEnv, SUBAGENT_PLATFORM_MENTION_TEST_MODE: "0" },
    );

    assert.deepEqual(
      stdio.getServerCapabilities()?.experimental?.["codex/sandbox-state-meta"],
      {},
    );

    assert.equal(
      (stdio.getServerCapabilities() as any)?.extensions?.["openai/settings"],
      undefined,
    );

    assert.equal(
      stdio.getServerCapabilities()?.experimental?.["openai/settings"],
      undefined,
    );

    assert.equal(stdio.getInstructions(), serverInstructions);
    const stdioTools = await stdio.listTools();

    // The SDKs emit different JSON Schema draft identifiers for the same contract.
    const schemaShape = (schema: unknown) => {
      if (!schema) return schema;
      const { $schema: _draft, ...shape } = schema as Record<string, unknown>;

      return shape;
    };

    // Icons and task execution support differ between the two SDK servers.
    const definitionsByName = (list: typeof tools) =>
      Object.fromEntries(
        list.tools.map((tool) => [
          tool.name,
          {
            title: tool.title,
            description: tool.description,
            annotations: tool.annotations,
            _meta: tool._meta,
            inputSchema: schemaShape(tool.inputSchema),
            outputSchema: schemaShape(tool.outputSchema),
          },
        ]),
      );

    // The proxy advertises the service's tool contract: names, metadata,
    // schemas, annotations and descriptions. It also lists the Codex host's
    // own tools, which the HTTP MCP server leaves out.
    const { app_check_plugin_installs: hostTool, ...shared } =
      definitionsByName(stdioTools);

    assert.ok(hostTool);
    assert.deepEqual(shared, definitionsByName(tools));

    const settingsRead = await stdio.callTool({
      name: "get_settings",
      arguments: {},
    });

    assert.ok(!settingsRead.isError);

    assert.equal(
      (settingsRead.structuredContent as any).values.models.providers.fixture
        .model,
      "",
    );

    const nativeUpdated = await stdio.callTool({
      name: "update_settings",
      arguments: {
        set: {
          models: {
            providers: { fixture: { model: "native-proxy-model" } },
            profiles: { reviewer: { reasoning_effort: "high" } },
          },
        },
      },
    });

    assert.ok(!nativeUpdated.isError);

    assert.equal(
      (nativeUpdated.structuredContent as any).values.models.providers.fixture
        .model,
      "native-proxy-model",
    );

    assert.equal(
      (nativeUpdated.structuredContent as any).values.models.profiles.reviewer
        .reasoning_effort,
      "high",
    );

    const nativeReadback = await stdio.callTool({
      name: "get_settings",
      arguments: {},
    });

    assert.equal(
      (nativeReadback.structuredContent as any).values.models.providers.fixture
        .model,
      "native-proxy-model",
    );

    assert.equal(
      (await stdio.listResources()).resources.some(
        (resource) => resource.uri === "subagent-platform://providers/claude",
      ),
      false,
    );

    await assert.rejects(
      stdio.readResource({
        uri: "subagent-platform://providers/claude",
      }),
    );

    const proxyUi = await stdio.readResource({
      uri: (opener._meta as any).ui.resourceUri,
    });

    assert.deepEqual(proxyUi.contents, ui.contents);

    const { open, globalOpen } = await checkPanelScope(stdio);
    assert.equal(panel(open).tasks, undefined);
    assert.equal(panel(globalOpen).tasks, undefined);

    const proxyWorkers = await stdio.callTool({
      name: "list_workers",
      arguments: {},
    });

    const proxyStarted = await stdio.callTool({
      name: "start_task",
      arguments: {
        description: "Review [input]",
        provider: "fixture",
        repository: dir,
      },
      _meta: { "openai/session": "stdio-start", threadId: "ignored-thread" },
    });

    assert.equal(proxyStarted.isError, false);

    const misnamed = await stdio.callTool({
      name: "start_task",
      arguments: {
        description: "Review [input]",
        provider: "fixture",
        repository: dir,
        profile: "researcher",
        budget: { max_cost: 5 },
      },
    });

    assert.equal(misnamed.isError, true);
    const misnamedError = JSON.stringify(misnamed.content);
    assert.match(misnamedError, /Unrecognized key[^,]*profile/);
    assert.match(misnamedError, /Unrecognized key[^,]*max_cost/);

    const proxyTask = panel(proxyStarted).result as {
      id: string;
    };

    assert.deepEqual(panel(proxyStarted).panel_scope, {
      conversation_id: "stdio-start",
      repository: dir,
      revision: "HEAD",
    });

    assert.deepEqual(panel(proxyStarted).panel_selection, {
      task_id: proxyTask.id,
      tab: "chat",
    });

    assert.deepEqual(panel(proxyStarted).tasks, [panel(proxyStarted).result]);

    await checkGlobalCreation(stdio);
    assert.equal(proxyWorkers.isError, false);
    assert.ok(JSON.stringify(proxyWorkers.content).includes("fixture"));
  });
});

/** A service with projects enabled, serving the console on a local port. */
async function changeService(t: TestContext, prefix: string) {
  const dir = await realpath(await testDirectory(t, prefix));
  const repository = join(dir, "repo");
  execFileSync("git", ["init", "-q", repository]);

  const c = new Control(
    new Store(join(dir, "db.sqlite")),
    new Workspaces(join(dir, "worktrees"), [dir]),
    new Map(),
  );

  t.onTestFinished(() => c.close());

  c.projects = new Projects(c.store.database, c.workspaces, () =>
    c.store.sharedChanged(),
  );

  const auth = new Auth("token");

  const base = await serveBuiltPanel(t, c, auth);

  const task = (id: string, owner: string) =>
    testTask({
      id,
      owner,
      repository,
      title: "test",
      description: "test",
      status: "completed",
      created_at: now(),
      updated_at: now(),
      turn: 0,
    });

  // Calls a user tool as the console does, with the owner's session cookie.
  const userTool = async (owner: string, name: string, args: object) => {
    const response = await fetch(`${base}/api/user-tools/${name}`, {
      method: "POST",
      headers: {
        Cookie: `ac_session=${auth.session(owner)}`,
        "Content-Type": "application/json",
        "X-Subagent-Platform": "1",
      },
      body: JSON.stringify(args),
    });

    const body = (await response.json()) as {
      result?: unknown;
      error?: string;
    };

    assert.equal(response.status, 200, `${name}: ${body.error}`);

    return body.result;
  };

  const connectProxy = async () => {
    const { client } = await proxy(
      t,
      { data: repository },
      {
        SUBAGENT_PLATFORM_URL: base,
        SUBAGENT_PLATFORM_TOKEN: auth.token,
      },
    );

    return client;
  };

  return {
    c,
    auth,
    base,
    repository,
    task,
    userTool,
    connectProxy,
  };
}

/** An open console event stream and a reader that consumes it. */
async function eventStream(base: string, headers: Record<string, string>) {
  const abort = new AbortController();

  const response = await fetch(base + "/api/events", {
    headers,
    signal: abort.signal,
  });

  assert.equal(response.status, 200);
  assert.ok(response.body);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";

  // Reads through `text`, returning it and what came before; keeps the rest.
  const until = async (text: string) => {
    while (!buffered.includes(text)) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`Stream ended before ${text}`);
      buffered += decoder.decode(value);
    }

    const end = buffered.indexOf(text) + text.length;
    const read = buffered.slice(0, end);
    buffered = buffered.slice(end);

    return read;
  };

  const close = async () => {
    abort.abort();
    await reader.cancel().catch(() => {});
  };

  return { until, close };
}

const changeCount = (text: string) => text.split("event: change").length - 1;

test("SSE requires authentication, streams each owner's revision on its changes and drafts, replays no events and releases its listeners", async (t) => {
  const { c, auth, base, repository, task, userTool } = await changeService(
    t,
    "ac-sse-",
  );

  const a = task("a", "local");
  const b = task("b", "other");

  c.store.save(a);
  c.store.save(b);
  c.store.eventOpaque(a, "test.first");
  c.store.eventOpaque(b, "test.secret");
  // A client that connects mid-message gets the draft so far.
  c.drafts.append("local", "a", "msg_a", "Hel");
  c.drafts.append("other", "b", "msg_b", "secret draft");

  assert.equal((await fetch(base + "/api/events")).status, 401);

  const local = await eventStream(base, { Authorization: "Bearer token" });

  const other = await eventStream(base, {
    Cookie: `ac_session=${auth.session("other")}`,
  });

  const change = (owner = "local") =>
    `event: change\ndata: ${c.store.revision(owner)}\n\n`;

  const initial = await local.until(change());
  await other.until(change("other"));

  await local.until(
    'event: delta\ndata: {"task_id":"a","message_id":"msg_a","text":"Hel","offset":0}\n\n',
  );

  // Each write, deletion and project change sends the revision again.
  c.store.eventOpaque(a, "test.live");
  const afterEvent = await local.until(change());

  await userTool("local", "app_register_project", { repository });
  const afterProject = await local.until(change());
  // The project list is shared, so the other owner hears of it too, and of
  // nothing in between: the local write sent it no change.
  assert.equal(changeCount(await other.until(change("other"))), 1);

  c.store.delete(a.id, "local");
  const afterDelete = await local.until(change());

  const revisions = [initial, afterEvent, afterProject, afterDelete].map(
    (text) => /event: change\ndata: (.+)\n/.exec(text)?.[1],
  );

  assert.equal(new Set(revisions).size, 4);

  // Another owner's writes reach only its stream; a draft still streams.
  c.store.eventOpaque(b, "test.secret_live");
  assert.equal(changeCount(await other.until(change("other"))), 1);
  c.drafts.append("local", "x", "msg_x", "lo");

  const delta = await local.until(
    'event: delta\ndata: {"task_id":"x","message_id":"msg_x","offset":0,"text":"lo"}\n\n',
  );

  assert.ok(!delta.includes("event: change"));

  const streamed = [initial, afterEvent, afterProject, afterDelete, delta].join(
    "",
  );

  assert.ok(!streamed.includes("secret"));
  assert.ok(!streamed.includes("test."));
  assert.ok(!streamed.includes("id:"));

  // Disconnected streams stop listening, so reconnects don't accumulate.
  await local.close();
  await other.close();

  await until(
    () =>
      c.store.bus.listenerCount("change") === 0 &&
      c.store.bus.listenerCount("draft") === 0,
  );
});

test("cancelling a proxy poll leaves later replies pending and other waits active", async (t) => {
  const { c, task, connectProxy, userTool } = await changeService(
    t,
    "ac-poll-",
  );

  const client = await connectProxy();
  const current = { ...task("a", "local"), conversation_id: "chat" };
  c.store.save(current);
  const { id: after } = c.store.eventOpaque(current, "test.started");

  const waiting = userTool("local", "app_wait_for_updates", {
    after: c.store.revision("local"),
    wait_ms: 25000,
  });

  waiting.catch(() => {});
  const stop = new AbortController();

  // Fractional seconds can give the proxy a non-integer millisecond deadline.
  const reading = client.callTool(
    {
      name: "list_messages",
      arguments: { task_id: current.id, after, wait_seconds: 20.1234 },
    },
    undefined,
    { signal: stop.signal },
  );

  await until(() => c.store.bus.listenerCount("change") === 2);
  stop.abort();
  await assert.rejects(reading);
  await until(() => c.store.bus.listenerCount("event") === 0);
  assert.equal(c.store.bus.listenerCount("change"), 1);

  const reply = c.store.event(current, "agent.reply", {
    text: "Late",
    turn: 1,
  });

  assert.deepEqual(await waiting, { revision: c.store.revision("local") });

  assert.deepEqual(
    c.pendingUpdates.pending("local", "chat").map((e) => e.id),
    [reply.id],
  );
});

test("chat deletes tasks only once the user confirms and reports those already deleted if it then fails", async (t) => {
  const { c, task, connectProxy } = await changeService(t, "ac-delete-");
  const client = await connectProxy();
  const task_ids = ["first", "second"];
  for (const id of task_ids) c.store.save(task(id, "local"));
  const db = c.store.database.client;
  const exec = db.exec.bind(db);

  vi.spyOn(db, "exec").mockImplementation((sql) => {
    if (sql === "PRAGMA incremental_vacuum") throw new Error("Vacuum failed");

    return exec(sql);
  });

  let prompt = "";

  const remove = (answer: ElicitResult) => {
    client.setRequestHandler(ElicitRequestSchema, async ({ params }) => {
      prompt = params.message;

      return answer;
    });

    return client.callTool({ name: "delete_tasks", arguments: { task_ids } });
  };

  const left = () => c.store.all().map(({ id }) => id);

  await remove({ action: "decline" });
  assert.ok(task_ids.every((id) => prompt.includes(id)));
  assert.deepEqual(left().sort(), task_ids);

  const reply = await remove({ action: "accept", content: { confirm: true } });
  assert.equal(reply.isError, true);
  assert.deepEqual(reply._meta?.deleted_task_ids, ["first"]);
  assert.deepEqual(left(), ["second"]);
});

test("a held update wait on the user-tools route returns the new revision when a task is deleted", async (t) => {
  const { c, task, userTool } = await changeService(t, "ac-wait-");
  const task_ids = ["a"];
  c.store.save(task("a", "local"));

  const { confirmation } = taskDeletionPreviewSchema.parse(
    await userTool("local", "app_preview_task_deletion", { task_ids }),
  );

  const before = c.store.revision("local");

  const waiting = userTool("local", "app_wait_for_updates", {
    after: before,
    wait_ms: 25_000,
  });

  // If an assertion fails first, closing the server rejects the wait.
  waiting.catch(() => {});

  // The wait is held once it listens for changes.
  await until(() => c.store.bus.listenerCount("change") === 1);

  const deleting = Date.now();

  assert.deepEqual(
    await userTool("local", "app_delete_tasks", { task_ids, confirmation }),
    {
      status: "deleted",
      deleted_task_ids: ["a"],
    },
  );

  const { revision } = (await waiting) as { revision: string };
  // Woken by the deletion, well before its 25 s wait would end.
  assert.ok(Date.now() - deleting < 10_000);
  assert.notEqual(revision, before);
  assert.equal(revision, c.store.revision("local"));
});

test("MCP 2.0 serves tools/resources without webhook capabilities on the authenticated endpoint", async (t) => {
  const dir = await realpath(await testDirectory(t, "ac-modern-"));

  const c = new Control(
    new Store(join(dir, "db.sqlite")),
    new Workspaces(join(dir, "worktrees"), [dir]),
    new Map([["fixture", fixtureProvider()]]),
  );

  t.onTestFinished(() => c.close());

  const base = await serveBuiltPanel(t, c, new Auth("token"));

  const rpc = async (
    method: string,
    args: Record<string, unknown> = {},
    authenticated = true,
  ) => {
    const response = await fetch(base + "/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": method,
        ...(args.name || args.uri
          ? { "Mcp-Name": String(args.name ?? args.uri) }
          : {}),
        ...(authenticated ? { Authorization: "Bearer token" } : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...args,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": {
              name: "test",
              version: "1",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });

    const text = await response.text();

    const json = mcpResponseJson(text);

    return { response, json };
  };

  assert.equal((await rpc("events/list", {}, false)).response.status, 401);
  const discovery = await rpc("server/discover");
  assert.equal(discovery.response.status, 200);
  assert.equal(discovery.json.result.resultType, "complete");
  assert.equal(discovery.json.result.capabilities.events, undefined);
  assert.ok(discovery.json.result.capabilities.tools);
  assert.ok(discovery.json.result.capabilities.resources);

  assert.equal(
    discovery.json.result.capabilities.extensions?.["openai/settings"],
    undefined,
  );

  assert.ok(discovery.json.result.supportedVersions.includes("2026-07-28"));

  for (const method of [
    "events/list",
    "events/subscribe",
    "events/unsubscribe",
  ]) {
    const rejected = await rpc(method);
    assert.equal(rejected.json.error.code, -32601);
  }

  const tools = await rpc("tools/list");

  const settings = await rpc("tools/call", {
    name: "get_settings",
    arguments: {},
  });

  assert.equal(
    settings.json.result.structuredContent.values.task.provider,
    "fixture",
  );

  assert.deepEqual(Object.keys(settings.json.result.structuredContent).sort(), [
    "schema",
    "values",
  ]);

  const updated = await rpc("tools/call", {
    name: "update_settings",
    arguments: {
      set: {
        task: { budget: { max_cost_usd: { enabled: true, amount: 2 } } },
      },
    },
  });

  assert.deepEqual(
    updated.json.result.structuredContent.values.task.budget.max_cost_usd,
    { enabled: true, amount: 2 },
  );

  const invalid = await rpc("tools/call", {
    name: "update_settings",
    arguments: {
      set: { task: { budget: { max_cost_usd: { amount: -1 } } } },
    },
  });

  assert.equal(invalid.json.result.isError, true);

  assert.match(
    invalid.json.result.content[0].text,
    /set\.task\.budget\.max_cost_usd\.amount/,
  );

  assert.ok(tools.json.result.tools.some((t: any) => t.name === "start_task"));

  const result = await rpc("tools/call", {
    name: "list_workers",
    arguments: {},
  });

  assert.ok(result.json.result, JSON.stringify(result.json));

  assert.ok(
    result.json.result.structuredContent.result.some(
      (w: any) => w.provider === "fixture",
    ),
  );

  const opener = tools.json.result.tools.find(
    (t: any) => t.name === "open_subagent_platform",
  );

  assert.ok(opener?._meta?.ui?.resourceUri);

  const resource = await rpc("resources/read", {
    uri: opener._meta.ui.resourceUri,
  });

  assert.equal(
    resource.json.result.contents[0].mimeType,
    "text/html;profile=mcp-app",
  );
});
