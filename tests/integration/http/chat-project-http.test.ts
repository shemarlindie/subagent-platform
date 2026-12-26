import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { test, type TestContext } from "vitest";

import { fixtureProvider } from "../../../dev/service/fixture-provider-test-helpers.ts";
import { projectFixture } from "../../../src/core/service/features/projects/projects-test-harness.ts";
import type { Projects } from "../../../src/core/service/features/projects/projects.ts";
import { Control } from "../../../src/core/service/features/tasks/runtime/control.ts";
import type { PanelOutput } from "../../../src/core/shared/panel/panel-contract.ts";
import { claudeCodeHost } from "../../../src/hosts/claude-code/service/host.ts";
import { codexHost } from "../../../src/hosts/codex/service/host.ts";
import { testHost } from "../../support/helpers.ts";
import { testDirectoryLinks } from "../../support/links.ts";
import { copyCommittedRepository } from "../../support/repository-test-harness.ts";
import { serveSession } from "./http-test-harness.ts";

async function fixture(t: TestContext) {
  const { dir, store, workspaces, projects, repo } = await projectFixture(t);

  const c = new Control(
    store,
    workspaces,
    new Map([["fixture", fixtureProvider()]]),
  );

  c.projects = projects;

  const session = await serveSession(t, c, dir, [codexHost, claudeCodeHost]);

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
        workspace_strategy: "current_repo",
      },
      claude(directory),
    );

  return { c, dir, projects, ...session, repo, setAuto, claude, start };
}

const hostHeader = (repository: string) => ({
  "X-Host-Directory": encodeURIComponent(pathToFileURL(repository).href),
});

const startTask = (repository?: string) => ({
  description: "Review the current project",
  provider: "fixture",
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

test("Codex directs both callers to approve only the requested project", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("trusted");
  const headers = { ...f.bearer, ...hostHeader(repository) };
  const listed = await f.post("/api/tools/list_projects", {}, headers);
  assert.equal(listed.status, 200);
  assert.deepEqual((await listed.json()).result, []);

  assert.equal(
    (await f.post("/api/tools/get_panel_context", {}, headers)).status,
    200,
  );

  assert.deepEqual(registered(f), []);

  async function blockedStart(target: string) {
    const body = startTask(target);
    const parent = await f.post("/api/tools/start_task", body, headers);
    const panel = await f.post("/api/user-tools/app_start_task", body, headers);

    assert.equal(parent.status, 400);
    assert.equal(panel.status, 400);
    const { error, review_project } = await panel.json();
    const agent = await parent.json();
    assert.equal(review_project, target);
    assert.equal(agent.review_project, target);

    assert.ok(
      agent.error.includes(
        "open_subagent_platform with " +
          JSON.stringify({ review_project: target }),
      ),
    );

    assert.ok(error.includes(target));

    assert.ok(agent.error.endsWith(error));

    assert.deepEqual(registered(f), []);
    assert.equal(f.c.store.all().length, 0);

    if (target === repository) {
      assert.match(error, /Allow tasks here/);
    } else {
      assert.match(error, /sidebar.*Manage projects… → Add project/);
      assert.doesNotMatch(error, /Allow tasks here/);
    }
  }

  const other = await f.repo("other");
  await blockedStart(other);
  await blockedStart(await f.repo("trusted/nested"));

  await f.setAuto(false);
  const current = await f.post("/api/tools/get_current_project", {}, headers);
  assert.match((await current.json()).result.next_step, /Allow tasks here/);
  await blockedStart(repository);
  await blockedStart(other);

  const src = join(repository, "src");
  await mkdir(src);
  const wrong = await f.post("/api/tools/start_task", startTask(src), headers);
  assert.equal(wrong.status, 400);

  assert.equal(
    (await wrong.json()).error,
    `Use the repository root ${repository}`,
  );

  await f.post(
    "/api/user-tools/app_register_project",
    { repository: other },
    f.cookie,
  );

  await expectTarget(
    f.post("/api/tools/start_task", startTask(other), headers),
    other,
  );

  assert.deepEqual(registered(f), [other]);
});

test("a parent grant leaves a plain folder inside it available for separate approval", async (t) => {
  const f = await fixture(t);
  const notes = join(f.dir, "notes");
  await mkdir(notes);
  await f.projects.register(f.dir, "parent");

  const start = (repository: string) =>
    f.post("/api/tools/start_task", startTask(repository), f.bearer);

  const parent = await start(f.dir);
  assert.equal(parent.status, 400);

  assert.match(
    (await parent.json()).error,
    /Choose a Git repository inside it/,
  );

  const child = await start(notes);
  assert.equal(child.status, 400);
  assert.equal((await child.json()).review_project, notes);
  assert.deepEqual(registered(f), [f.dir]);
});

test("Codex rejects a subfolder target before approving the discovered root", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("project");
  const src = join(repository, "src");
  await mkdir(src);

  const headers = { ...f.bearer, ...hostHeader(src) };
  const current = await f.post("/api/tools/get_current_project", {}, headers);
  const { result } = await current.json();
  assert.equal(result.repository, repository);
  assert.deepEqual(registered(f), []);

  const refused = await f.post(
    "/api/tools/start_task",
    startTask(src),
    headers,
  );

  assert.equal(refused.status, 400);
  assert.deepEqual(registered(f), []);
  assert.equal(f.c.store.all().length, 0);
  assert.ok((await refused.json()).error.endsWith(repository));

  const retry = await f.post(
    "/api/tools/start_task",
    startTask(result.repository),
    headers,
  );

  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).result.repository, repository);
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
});

test("MCP get_current_project reports the thread root without registering it", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("mcp-project");
  const client = await f.connect();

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

  const other = await f.repo("another");

  const denied = await client.callTool({
    name: "app_start_task",
    arguments: startTask(other),
    _meta,
  });

  assert.equal(denied.isError, true);
  assert.equal(denied._meta?.review_project, other);

  const review = await client.callTool({
    name: "open_subagent_platform",
    arguments: { review_project: other },
    _meta,
  });

  const launch = review.structuredContent as PanelOutput;
  assert.equal(launch.review_project, other);
  assert.equal(launch.panel_project_candidate?.repository, repository);
  assert.equal(launch.panel_scope.repository, undefined);

  for (const args of [
    { review_project: "relative" },
    { review_project: "/misleading\npath" },
    { review_project: other, task_id: "x" },
  ]) {
    const invalid = await client.callTool({
      name: "open_subagent_platform",
      arguments: args,
      _meta,
    });

    assert.equal(invalid.isError, true);
  }

  assert.deepEqual(registered(f), []);
});

test("HTTP exposes project registration only to the panel", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("panel-project");
  const client = await f.connect();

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
    const draft = join(notes, "draft");
    await mkdir(draft, { recursive: true });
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
    await expectTarget(f.start(child, draft), child);
    assert.deepEqual(registered(f), [parent, child]);

    await f.projects.register(notes);
    await expectTarget(f.start(child, draft), notes);

    const code = await f.repo("reports/client/code");
    await expectReview(f.start(child, code), code);

    await f.projects.register(code);
    await expectTarget(f.start(child, code), code);
  },
);
