import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { test, type TestContext } from "vitest";

import { fixtureProvider } from "../../../dev/service/fixture-provider-test-helpers.ts";
import { projectFixture } from "../../../src/core/service/features/projects/projects-test-harness.ts";
import type { Projects } from "../../../src/core/service/features/projects/projects.ts";
import { Control } from "../../../src/core/service/features/tasks/runtime/control.ts";
import { application } from "../../../src/core/service/platform/server/app.ts";
import { Auth } from "../../../src/core/service/platform/server/auth.ts";
import { claudeCodeHost } from "../../../src/hosts/claude-code/service/host.ts";
import { codexHost } from "../../../src/hosts/codex/service/host.ts";
import { testHost } from "../../support/helpers.ts";
import { testDirectoryLinks } from "../../support/links.ts";
import { copyCommittedRepository } from "../../support/repository-test-harness.ts";
import { loginSession, serveWithControl } from "./http-test-harness.ts";

const token = "project-test-token";

async function fixture(t: TestContext) {
  const { dir, store, workspaces, projects, repo } = await projectFixture(t);

  const html = join(dir, "app.html");
  await writeFile(html, "<!doctype html><title>Project registration</title>");

  const c = new Control(
    store,
    workspaces,
    new Map([["fixture", fixtureProvider()]]),
  );

  c.projects = projects;

  const app = application(
    c,
    new Auth(token),
    [codexHost, claudeCodeHost],
    "http://127.0.0.1:17317",
    html,
  );

  const base = await serveWithControl(t, c, app);
  const session = await loginSession(base, token);

  const setAuto = async (value: boolean) =>
    assert.equal(
      (
        await session.post(
          "/api/user-tools/app_update_settings",
          { set: { projects: { auto_register_chat: value } } },
          session.cookie,
        )
      ).status,
      200,
    );

  const claude = (directory?: string) => ({
    ...session.bearer,
    "X-Host": "claude-code",
    ...(directory && hostHeader(directory)),
  });

  const start = (directory: string | undefined, repository?: string) =>
    session.post(
      "/api/tools/start_task",
      {
        ...startTask(repository),
        provider: "fixture",
        workspace_strategy: "current_repo",
      },
      claude(directory),
    );

  return { c, dir, projects, base, ...session, repo, setAuto, claude, start };
}

const hostHeader = (repository: string) => ({
  "X-Host-Directory": encodeURIComponent(pathToFileURL(repository).href),
});

const startTask = (repository?: string) => ({
  description: "Review the current project",
  repository,
});

const registered = (f: { projects: Projects }) =>
  f.projects.list().map((p) => p.repository);

async function expectTarget(start: Promise<Response>, repository: string) {
  const response = await start;
  const { result, error } = await response.json();
  assert.equal(response.status, 200, error);
  assert.equal(result.repository, repository);

  return result;
}

async function expectReview(start: Promise<Response>, repository: string) {
  const response = await start;
  assert.equal(response.status, 400);
  const { error } = await response.json();
  const args = JSON.stringify({ review_project: repository });
  assert.match(error, /open_panel/);
  assert.doesNotMatch(error, /console/i);
  assert.ok(error.includes(args), error);
}

test("HTTP auto-registration happens only on task start for the trusted thread root", async (t) => {
  const f = await fixture(t);

  const repository = await f.repo("trusted");
  const other = await f.repo("other");

  const header = { ...f.bearer, ...hostHeader(repository) };
  // Read-only tools never register, even with trusted metadata.
  const listed = await f.post("/api/tools/list_projects", {}, header);
  assert.equal(listed.status, 200);
  assert.deepEqual((await listed.json()).result, []);

  assert.equal(
    (await f.post("/api/tools/get_panel_context", {}, header)).status,
    200,
  );

  assert.deepEqual(registered(f), []);
  // A task for a different repository does not register the thread root.
  await f.post("/api/tools/start_task", startTask(other), header);
  assert.deepEqual(registered(f), []);

  // Registration precedes task validation, so it holds even if the start fails.
  await f.post(
    "/api/tools/start_task",
    startTask(join(repository, ".")),
    header,
  );

  assert.deepEqual(registered(f), [repository]);
});

test("HTTP auto-registration rejects model opt-out, body and cookie spoofing, and malformed headers", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("trusted");

  const modelChange = await f.post("/api/tools/update_settings", {
    set: { projects: { auto_register_chat: false } },
  });

  assert.equal(modelChange.status, 400);

  assert.equal(
    f.c.settings.values("local", testHost).projects.auto_register_chat,
    true,
  );

  assert.equal(
    (
      await f.post("/api/tools/start_task", {
        ...startTask(repository),
        host_directory: pathToFileURL(repository).href,
      })
    ).status,
    400,
  );

  await f.post("/api/tools/start_task", startTask(repository), {
    ...f.cookie,
    ...hostHeader(repository),
  });

  await f.post("/api/tools/start_task", startTask(repository), {
    ...f.bearer,
    "X-Host-Directory": "%E0%A4%A",
  });

  assert.deepEqual(registered(f), []);
  await f.setAuto(false);

  await f.post("/api/tools/start_task", startTask(repository), {
    ...f.bearer,
    ...hostHeader(repository),
  });

  assert.deepEqual(registered(f), []);
});

test("MCP get_current_project reports the thread root without registering it", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("mcp-project");
  const client = new Client({ name: "chat-project-test", version: "1.0.0" });
  t.onTestFinished(() => client.close());

  await client.connect(
    new StreamableHTTPClientTransport(new URL(f.base + "/mcp"), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );

  const missing = await client.callTool({
    name: "get_current_project",
    arguments: {},
  });

  assert.equal(missing.isError, true);
  assert.match(JSON.stringify(missing.content), /Add project/);

  const _meta = {
    "codex/sandbox-state-meta": { sandboxCwd: pathToFileURL(repository).href },
  };

  const result = await client.callTool({
    name: "get_current_project",
    arguments: {},
    _meta,
  });

  assert.notEqual(result.isError, true);

  const current = (result.structuredContent as { result?: unknown } | undefined)
    ?.result as Record<string, unknown>;

  assert.equal(current.repository, repository);
  assert.equal(current.registered, false);
  assert.equal(current.auto_register_on_task_start, true);
  assert.match(String(current.next_step), /Allow tasks here/);

  await client.callTool({
    name: "open_subagent_platform",
    arguments: {},
    _meta,
  });

  assert.deepEqual(registered(f), []);
});

test("HTTP exposes project registration only to the panel", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("panel-project");
  const client = new Client({ name: "panel-project-test", version: "1.0.0" });
  t.onTestFinished(() => client.close());

  await client.connect(
    new StreamableHTTPClientTransport(new URL(f.base + "/mcp"), {
      requestInit: {
        headers: { Authorization: `Bearer ${token}` },
      },
    }),
  );

  const { tools } = await client.listTools();

  const register = tools.find((tool) => tool.name === "app_register_project");

  assert.ok(register);

  assert.deepEqual(
    (register._meta as { ui: { visibility: string[] } }).ui.visibility,
    ["app"],
  );

  assert.deepEqual(registered(f), []);

  const rejected = await f.post("/api/tools/app_register_project", {
    repository,
  });

  assert.equal(rejected.status, 400);
  assert.deepEqual(registered(f), []);

  const accepted = await f.post(
    "/api/user-tools/app_register_project",
    { repository },
    f.cookie,
  );

  assert.equal(accepted.status, 200);

  assert.deepEqual((await accepted.json()).result, {
    repository,
    kind: "repository",
  });

  assert.equal(await f.projects.resolve(repository), repository);
  assert.equal(f.c.store.all().length, 0);
});

test("Claude Code tasks use the session's project without an approval step", async (t) => {
  const f = await fixture(t);
  const project = join(f.dir, "session-project");
  await copyCommittedRepository(project);

  const subfolder = join(project, "packages", "app");
  await mkdir(subfolder, { recursive: true });
  const plain = join(f.dir, "plain-folder");
  await mkdir(plain);
  const other = await f.repo("other-project");

  await f.setAuto(false);
  await expectTarget(f.start(subfolder), project);
  await expectTarget(f.start(plain), plain);
  await expectTarget(f.start(project, subfolder), project);
  assert.deepEqual(registered(f).sort(), [plain, project].sort());

  const linked = join(f.dir, "linked");

  execFileSync("git", [
    "-C",
    project,
    "worktree",
    "add",
    "-q",
    "--detach",
    linked,
  ]);

  await mkdir(join(linked, "src"));
  await expectTarget(f.start(project, join(linked, "src")), linked);
  await expectTarget(f.start(other, linked), linked);

  const nested = await f.repo("linked/nested");
  await f.projects.register(nested);
  const outside = await f.start(project, nested);
  assert.equal(outside.status, 400);

  assert.ok((await outside.json()).error.includes(nested));

  await expectReview(f.start(project, other), other);
  assert.ok(!registered(f).includes(other));
});

test("Claude Code checks the requested project on every start without registering the source", async (t) => {
  const f = await fixture(t);
  const source = await f.repo("source");
  const target = join(f.dir, "other project");
  await copyCommittedRepository(target);
  const parent = join(f.dir, "projects");
  const inherited = await f.repo("projects/client");
  await f.projects.register(parent, "parent");

  const headers = f.claude(source);

  const startFromPane = () =>
    f.post(
      "/api/user-tools/app_start_task",
      {
        ...startTask(target),
        provider: "fixture",
        conversation_id: "session",
        workspace_strategy: "worktree",
      },
      headers,
    );

  const approve = (repository: string) =>
    f.post(
      "/api/user-tools/app_register_project",
      { repository, exact: true },
      headers,
    );

  await expectReview(f.start(source, target), target);
  assert.equal((await approve(target)).status, 200);
  const task = await expectTarget(startFromPane(), target);
  assert.equal(task.workspace_strategy, "worktree");
  assert.equal(task.conversation_id, "session");

  // A stale review must not replace the grant that covers the child.
  assert.equal((await approve(parent)).status, 400);
  await expectTarget(f.start(parent, inherited), inherited);
  await expectTarget(f.start(source, inherited), inherited);

  for (const root of [target, inherited]) {
    const child = join(root, "src");
    await mkdir(child);
    const response = await f.start(source, child);
    assert.equal(response.status, 400);

    assert.equal(
      (await response.json()).error,
      `Use the checkout root ${root}.`,
    );
  }

  f.projects.remove(target);
  assert.equal((await startFromPane()).status, 400);
  assert.equal((await f.start(source, target)).status, 400);
  assert.deepEqual(registered(f), [parent]);
});

testDirectoryLinks(
  "a plain Claude Code session keeps its own default when another project is approved",
  async (linkDirectory, t) => {
    const f = await fixture(t);
    const parent = join(f.dir, "reports");
    const child = join(parent, "client");
    const notes = join(child, "notes");
    await mkdir(notes, { recursive: true });
    await f.projects.register(parent);

    const headers = f.claude(child);

    const current = await f.post("/api/tools/get_current_project", {}, headers);
    assert.equal((await current.json()).result.repository, child);

    const panel = await f.post(
      "/api/tools/get_panel_context",
      { host_directory: pathToFileURL(child).href },
      headers,
    );

    assert.equal(
      (await panel.json()).result.panel_project_candidate.repository,
      child,
    );

    assert.deepEqual(registered(f), [parent]);

    await expectTarget(f.start(child, parent), parent);
    assert.deepEqual(registered(f), [parent]);

    const missing = await f.start(undefined, parent);

    assert.equal(missing.status, 400);
    assert.match((await missing.json()).error, /session's folder/);

    const outside = join(child, "outside");
    const destination = await f.repo("unapproved");
    await linkDirectory(destination, outside);
    await expectReview(f.start(child, outside), destination);

    assert.equal((await f.start(join(f.dir, "gone"), parent)).status, 400);

    await expectTarget(f.start(child), child);
    await expectTarget(f.start(child, notes), child);
    assert.deepEqual(registered(f), [parent, child]);

    const code = await f.repo("reports/client/code");
    await expectReview(f.start(child, code), code);

    await f.projects.register(code);
    await expectTarget(f.start(child, code), code);

    await f.projects.register(notes);
    const draft = join(notes, "draft");
    await mkdir(draft);
    await expectTarget(f.start(child, draft), notes);
  },
);
