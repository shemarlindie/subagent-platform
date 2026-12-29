import assert from "node:assert/strict";
import { symlink, unlink } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test, vi } from "vitest";
import * as z from "zod";

import { Projects } from "../../../src/core/service/features/projects/projects.ts";
import {
  eventData,
  PromptRecorder,
  until,
} from "../../../src/core/service/features/tasks/runtime/control-test-harness.ts";
import { callTool } from "../../../src/core/service/platform/server/tools.ts";
import { projectReview as reviewSchema } from "../../../src/core/shared/projects/project-review.ts";
import type { Task } from "../../../src/core/shared/tasks/model.ts";
import { claudeCodeHost } from "../../../src/hosts/claude-code/service/host.ts";
import { setupClaudePermissions } from "../../../src/providers/claude/service/configuration/permissions-test-harness.ts";
import { claudeProjectSettings } from "../../../src/providers/claude/service/configuration/project-settings.ts";
import { testHost } from "../../support/helpers.ts";
import { copyCommittedRepository } from "../../support/repository-test-harness.ts";

function waitingRequest(task: Task) {
  assert.ok(task.project_review);

  return { task_id: task.id, request_id: task.project_review.id };
}

/** Real local settings decisions and user routes with a worker that only records prompts. */
async function projectReview() {
  const worker = Object.assign(new PromptRecorder(), {
    projectSettings: claudeProjectSettings(() => {}),
  });

  const readiness = vi.spyOn(worker, "readiness");
  const { validateSession } = worker.taskPolicy;
  const { c, store, request } = await setupClaudePermissions(worker);
  // The fixture owns its sessions in memory. Claude's validator expects a transcript on disk.
  worker.taskPolicy = { ...worker.taskPolicy, validateSession };
  const projects = new Projects(store.database, c.workspaces);
  c.projects = projects;
  await projects.register(request.repository);
  const approvals = () => projects.approvals.list("alice");

  const ui = (name: string, args: unknown) =>
    callTool(c, "alice", name, args, testHost, "user");

  const updateApproval = (servers: boolean | null, saved = approvals()[0]) => {
    assert.ok(saved);

    return ui("app_update_project_approval", { ...saved, servers });
  };

  const start = (fields = {}) =>
    c.start("alice", { ...request, ...fields }, testHost, "parent");

  const get = (id: string) => store.get(id, "alice");

  const group = () => {
    const [review] = c.reviews.list("alice");
    assert.ok(review);

    return review;
  };

  const answer = (review = group(), servers = true) =>
    c.reviews.answer("alice", {
      action: review.kind,
      requests: review.tasks,
      ...(review.offer_servers && { servers }),
    });

  async function anotherCheckout() {
    const other = join(request.repository, "..", "other");
    await copyCommittedRepository(other);
    await projects.register(other);

    return other;
  }

  async function completedTask(servers = true) {
    const { id } = await start();
    await answer(group(), servers);
    await until(() => get(id).status === "completed");

    return id;
  }

  return {
    c,
    store,
    request,
    anotherCheckout,
    completedTask,
    worker,
    readiness,
    projects,
    approvals,
    updateApproval,
    ui,
    start,
    get,
    group,
    answer,
  };
}

test("a Claude session keeps the requested alias through project review", async () => {
  const { c, anotherCheckout, request, group, answer, approvals, readiness } =
    await projectReview();

  const other = await anotherCheckout();
  const path = join(request.repository, "..", "alias");
  await symlink(other, path, "junction");

  await callTool(
    c,
    "alice",
    "start_task",
    { ...request, repository: path, conversation_id: "here" },
    claudeCodeHost,
    "parent",
    pathToFileURL(request.repository).href,
  );

  const shown = group();
  expect(shown.repository).toBe(other);
  await unlink(path);
  await symlink(request.repository, path, "junction");
  await answer(shown);

  expect(group().kind).toBe("retry");
  expect(approvals()).toEqual([]);
  expect(readiness).not.toHaveBeenCalled();
});

test("a project wait uses no worker and declining the first start prevents reuse", async () => {
  const { c, store, start, get, readiness, approvals, ui } =
    await projectReview();

  const task = await start();
  const request = waitingRequest(task);
  const { task_id } = request;

  expect(task.project_review).toMatchObject({
    kind: "allow",
    offer_servers: true,
  });

  expect(c.idle()).toBe(true);
  expect(store.events(task_id, "alice")).toEqual([]);

  expect(
    await callTool(
      c,
      "alice",
      "list_messages",
      { task_id, wait_seconds: 1 },
      testHost,
    ),
  ).toMatchObject({
    status: "waiting",
    turn: 0,
    running: false,
    waiting_reason: "Waiting for project approval",
  });

  expect(await c.taskModels.read(task)).toEqual([]);
  expect(await c.commands("alice", task_id)).toEqual([]);

  await expect(
    ui("app_respond", { ...request, type: "permission", approved: true }),
  ).rejects.toThrow(/Waiting/);

  await expect(c.send("alice", task_id, "go", "parent")).rejects.toThrow(
    /Waiting/,
  );

  const cancel = () =>
    ui("app_answer_project_review", { action: "cancel", requests: [request] });

  await cancel();
  await expect(cancel()).rejects.toThrow(/changed/);

  expect(get(task_id)).toMatchObject({
    turn: 0,
    runtime_ms: 0,
    status: "interrupted",
    project_cancelled: true,
  });

  await expect(c.send("alice", task_id, "again", "parent")).rejects.toThrow(
    /cancelled/,
  );

  expect(readiness).not.toHaveBeenCalled();
  expect(approvals()).toEqual([]);
});

test("only the user's exact group can start, even with two clients and a later request", async () => {
  const flow = await projectReview();
  const { c, get, start, ui, readiness } = flow;

  const other = await flow.anotherCheckout();
  const a = await start({ conversation_id: "here" });

  const b = await start({
    conversation_id: "here",
    description: "Check errors",
  });

  const different = await start({ conversation_id: "here", repository: other });

  const group = c.reviews
    .list("alice", "here")
    .find((g) => g.repository === a.repository);

  assert.ok(group);
  const later = await start({ conversation_id: "another" });
  expect(group.tasks.map((t) => t.task_id).sort()).toEqual([a.id, b.id].sort());
  expect(c.reviews.list("alice", "another")[0]?.tasks).toHaveLength(1);
  expect(c.reviews.list("bob")).toEqual([]);

  const requests = [waitingRequest(a), waitingRequest(b)];
  const args = { requests, action: "allow", servers: true };
  const tool = "app_answer_project_review";

  await expect(callTool(c, "alice", tool, args, testHost)).rejects.toThrow(
    /user interface/,
  );

  await expect(
    callTool(c, "bob", tool, args, testHost, "user"),
  ).rejects.toThrow();

  await expect(ui(tool, { requests, action: "allow" })).rejects.toThrow();

  await expect(
    ui(tool, { ...args, requests: [...requests, ...requests] }),
  ).rejects.toThrow();

  await expect(
    ui(tool, {
      ...args,
      requests: [...requests, waitingRequest(different)],
    }),
  ).rejects.toThrow();

  expect(readiness).not.toHaveBeenCalled();

  readiness.mockImplementationOnce(async () => {
    await ui("app_rename_task", {
      task_id: a.id,
      title: "Renamed during sign-in",
    });

    return { ready: true, details: {} };
  });

  const two = await Promise.allSettled([ui(tool, args), ui(tool, args)]);
  expect(two.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  await until(() => [a, b].every((t) => get(t.id).status === "completed"));
  expect(readiness).toHaveBeenCalledTimes(2);
  expect(get(different.id).status).toBe("waiting");
  expect(get(a.id).title).toBe("Renamed during sign-in");

  for (const t of [a, b]) {
    expect(eventData(flow.store, t.id, "task.queued")).toHaveLength(1);
  }

  expect(flow.approvals()).toEqual([
    expect.objectContaining({
      repository: flow.request.repository,
      servers: true,
    }),
  ]);

  const [refreshed] = c.reviews.list("alice", "another");
  assert.ok(refreshed);
  expect(refreshed.kind).toBe("continue");
  expect(get(later.id)).toMatchObject({ status: "waiting", turn: 0 });

  await expect(
    ui(tool, { ...args, requests: [waitingRequest(later)] }),
  ).rejects.toThrow(/changed/);

  await flow.answer(refreshed);
  await until(() => get(later.id).status === "completed");
});

async function manualReview(fields = {}) {
  const flow = await projectReview();
  const { c, request } = flow;
  const draft = { ...request, ...fields, conversation_id: "draft" };
  const directory = pathToFileURL(request.repository).href;

  const start = (fields = {}) =>
    callTool(
      c,
      "alice",
      "app_start_task",
      { ...draft, ...fields },
      testHost,
      "user",
      directory,
    );

  const ask = async () => {
    const { project_review } = z
      .strictObject({ project_review: reviewSchema })
      .parse(await start());

    return { request_id: project_review.id, action: "allow", servers: false };
  };

  const submit = (project_answer: unknown, fields = {}) =>
    start({ ...fields, project_answer });

  return { ...flow, ask, submit };
}

test("after approval only an explicit blocked model returns the user to the draft", async () => {
  const { c, worker, ask, submit, store, start } = await manualReview({
    model: "opus",
  });

  const answer = await ask();

  worker.policy = async () => ({
    managed: true,
    blocked: [],
    notes: [],
    available_models: ["haiku"],
  });

  await expect(submit(answer)).rejects.toThrow(
    /Managed policy.*Choose another model/,
  );

  expect(store.all()).toHaveLength(0);

  c.settings.update(
    "alice",
    { set: { models: { providers: { claude: { model: "opus" } } } } },
    testHost,
  );

  const inherited = await start();
  expect(inherited.model).toBeUndefined();

  expect(eventData(store, inherited.id, "agent.limited")).toContainEqual(
    expect.objectContaining({ setting: "model", requested: "opus" }),
  );
});

test("a manual confirmation expires and cannot change the draft or create a task on cancel", async () => {
  const { ask, submit, store, readiness, approvals } = await manualReview();

  const first = await ask();

  await expect(submit(first, { description: "Replacement" })).rejects.toThrow(
    /draft changed/,
  );

  expect(
    await submit({ request_id: first.request_id, action: "cancel" }),
  ).toEqual({ cancelled: true });

  await expect(submit(first)).rejects.toThrow(/expired/);
  const expired = await ask();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 16 * 60_000);
  await expect(submit(expired)).rejects.toThrow(/expired/);
  clock.mockRestore();
  expect(readiness).not.toHaveBeenCalled();
  expect(store.withStatus(["waiting", "queued"])).toEqual([]);
  expect(approvals()).toEqual([]);
  const fresh = await ask();

  expect(await submit(fresh)).toMatchObject({
    provider: "claude",
    status: "queued",
  });

  await expect(submit(fresh)).rejects.toThrow(/expired/);
  expect(approvals()[0]?.servers).toBe(false);
});

test.each(["before", "during"])(
  "losing project access %s a manual answer returns to project approval",
  async (when) => {
    const { c, request, worker, projects, store, approvals, ask, submit } =
      await manualReview();

    const answer = await ask();
    const remove = () => c.removeProject("alice", request.repository);

    if (when === "before") {
      await remove();
    } else {
      const gate = worker.projectSettings;
      const inspect = gate.inspect.bind(gate);

      vi.spyOn(gate, "inspect").mockImplementationOnce(async (input) => {
        await remove();

        return inspect(input);
      });
    }

    expect(await submit(answer)).toMatchObject({
      review_project: request.repository,
    });

    expect(projects.list()).toEqual([]);
    expect(store.all()).toEqual([]);
    expect(approvals()).toEqual([]);

    await projects.register(request.repository);
    await expect(submit(answer)).rejects.toThrow(/expired/);
  },
);

test("a failed write stays blocked and sign-in retry keeps the saved server choice", async () => {
  const { projects, start, group, get, answer, readiness, approvals } =
    await projectReview();

  const t = await start();

  vi.spyOn(projects.approvals, "allow").mockImplementationOnce(() => {
    throw new Error("storage unavailable");
  });

  await answer();

  expect(get(t.id).project_review).toMatchObject({
    kind: "retry",
    saved: false,
    error: "storage unavailable",
  });

  expect(approvals()).toEqual([]);
  expect(readiness).not.toHaveBeenCalled();
  await answer();

  readiness.mockResolvedValueOnce({
    ready: false,
    message: "Sign in again",
    details: {},
  });

  await answer(group(), false);

  expect(get(t.id)).toMatchObject({
    turn: 0,
    status: "waiting",
    project_review: { kind: "retry", saved: true, error: "Sign in again" },
  });

  const saved = approvals();
  expect(saved[0]?.servers).toBe(false);
  await answer();
  await until(() => get(t.id).status === "completed");
  expect(approvals()).toEqual(saved);

  expect(get(t.id).project_scope).toMatchObject({
    settings: true,
    servers: false,
  });
});

test("changing access or settings invalidates an outstanding answer before any discovery", async () => {
  const { c, projects, request, start, group, answer, approvals, readiness } =
    await projectReview();

  await start();
  const stale = group();
  projects.remove(request.repository, true);
  await projects.register(request.repository);
  await answer(stale);
  expect(group().kind).toBe("retry");
  await answer();
  const settings = group();

  c.settings.update(
    "alice",
    { set: { providers: { claude: { user_mcp: false } } } },
    testHost,
  );

  await answer(settings);
  expect(group().kind).toBe("retry");
  expect(approvals()).toEqual([]);
  expect(readiness).not.toHaveBeenCalled();
  await answer();
  expect(group().offer_servers).toBe(false);
  await answer();
  expect(approvals()[0]?.servers).toBe(false);
  projects.remove(request.repository, true);
  expect(approvals()).toEqual([]);
});

test("a stale Undo leaves the replacement approval and its starting task intact", async () => {
  const { request, projects, completedTask, ui, readiness, start, approvals } =
    await projectReview();

  const stale = projects.remove(request.repository);
  const replacement = await projects.register(request.repository);
  await completedTask(false);
  const saved = approvals();
  readiness.mockClear();

  readiness.mockImplementationOnce(async () => {
    await expect(ui("app_remove_project", stale)).rejects.toThrow(
      /approval changed/,
    );

    return { ready: true, details: {} };
  });

  expect((await start()).status).toBe("queued");
  expect(readiness).toHaveBeenCalled();
  expect(approvals()).toEqual(saved);

  assert("grant_revision" in replacement);
  const { repository, grant_revision } = replacement;
  const remove = { repository, grant_revision };
  expect(await ui("app_remove_project", remove)).toEqual(remove);
  expect(approvals()).toEqual([]);
});

const choice = (value: string) => ({
  value,
  displayName: value,
  description: "",
});

test("discovery reads models globally when checkout settings are disabled", async () => {
  const { c, worker, request } = await projectReview();
  const models = vi.spyOn(worker, "models");
  worker.projectSettings.independentModels = () => true;

  c.settings.update(
    "alice",
    { set: { providers: { claude: { claude_code_settings: false } } } },
    testHost,
  );

  await c.availableWorkers("alice", request.repository);
  expect(models).toHaveBeenCalledWith(expect.anything(), undefined, false);
});

test("revoking settings during sign-in stops further discovery and hides stale results", async () => {
  const { c, request, worker, readiness, updateApproval, start, answer, get } =
    await projectReview();

  const policy = vi.fn(async () => undefined);
  worker.policy = policy;
  const models = vi.spyOn(worker, "models");

  const revoke = async () => {
    await updateApproval(null);

    return { ready: true, details: {} };
  };

  const t = await start({ model: "opus" });
  readiness.mockImplementationOnce(revoke);
  await answer();
  expect(get(t.id)).toMatchObject({ turn: 0, status: "waiting" });
  expect(policy).not.toHaveBeenCalled();

  await answer();
  await answer();
  await until(() => get(t.id).status === "completed");
  models.mockClear();
  readiness.mockImplementationOnce(revoke);
  const [status] = await c.availableWorkers("alice", request.repository);
  expect(models).not.toHaveBeenCalled();
  expect(status?.models).toBeUndefined();
});

test("slow checkouts share capacity and interrupt releases a place for another start", async () => {
  const { c, start, answer, get } = await projectReview();
  c.concurrency = 2;
  const release = Promise.withResolvers<void>();
  const materialize = c.workspaces.materialize.bind(c.workspaces);

  const pending = vi
    .spyOn(c.workspaces, "materialize")
    .mockImplementation(async (...args) => {
      if (args[0].workspace_strategy === "worktree") await release.promise;

      return materialize(...args);
    });

  try {
    const first = await start({ workspace_strategy: "worktree" });
    await answer();
    const second = await start({ workspace_strategy: "worktree" });
    await until(() => pending.mock.calls.length === 2);
    const third = await start();
    expect(get(third.id).status).toBe("queued");
    await c.interrupt("alice", first.id);
    await until(() => get(third.id).status === "completed");
    expect(get(second.id).turn).toBe(0);
    release.resolve();
    await until(() => get(second.id).status === "completed");
    expect(get(first.id)).toMatchObject({ turn: 0, status: "interrupted" });
  } finally {
    release.resolve();
  }
});

test("a scope change before the first session keeps the original request", async () => {
  const { c, worker, request, start, answer, updateApproval, get } =
    await projectReview();

  vi.spyOn(worker, "run").mockRejectedValueOnce(
    new Error("Worker unavailable"),
  );

  const { id } = await start();
  await answer();
  await until(() => get(id).status === "failed");
  expect(get(id).session_id).toBeUndefined();
  await updateApproval(false);
  await c.send("alice", id, "Retry", "user");
  await until(() => get(id).status === "completed");
  expect(worker.prompts[0]).toContain(request.description);
});

test("granting servers keeps the session and recovery after withdrawal replays only later turns", async () => {
  const flow = await projectReview();
  const { c, store, get, worker } = flow;

  const id = await flow.completedTask(false);

  const send = async (text: string) => {
    const turn = get(id).turn;
    await c.send("alice", id, text, "user");
    await until(() => get(id).turn > turn && get(id).status === "completed");
  };

  const [old] = flow.approvals();
  assert.ok(old);
  await flow.updateApproval(true);

  await expect(flow.updateApproval(null, old)).rejects.toThrow(/changed/);

  await send("Use the new servers");
  expect(eventData(store, id, "task.session_started")).toEqual([]);
  await flow.updateApproval(false);
  await send("Use local files");

  expect(get(id).project_scope).toMatchObject({
    settings: true,
    servers: false,
  });

  expect(worker.prompts.at(-1)).toBe("Use local files");

  expect(eventData(store, id, "task.session_started")).toEqual([
    { reason: "project_settings" },
  ]);

  const task = get(id);
  delete task.session_id;
  store.save(task);
  await send("Keep going");
  const recovered = worker.prompts.at(-1);
  expect(recovered).toContain("Use local files");
  expect(recovered).toContain("Keep going");
  expect(recovered).not.toContain("Use the new servers");
  expect(recovered).not.toContain(flow.request.description);
});

test("cancelling a follow-up after revocation discards its input and preserves the previous turn", async () => {
  const flow = await projectReview();
  const { c, get } = flow;

  const id = await flow.completedTask();
  const previous = get(id).session_id;
  await flow.updateApproval(null);
  await c.send("alice", id, "Never send this", "user");

  expect(get(id)).toMatchObject({
    status: "waiting",
    turn: 1,
    session_id: previous,
  });

  await c.reviews.answer("alice", {
    requests: flow.group().tasks,
    action: "cancel",
  });

  expect(flow.approvals()).toEqual([]);
  await c.send("alice", id, "New instruction", "user");
  await flow.answer();
  await until(() => get(id).status === "completed");
  expect(flow.worker.prompts[1]).toBe("New instruction");
});

test("cold global discovery cannot block review or replace an approved checkout", async () => {
  const { c, worker, request, ask, submit, updateApproval, readiness, ui } =
    await manualReview();

  const global = Promise.withResolvers<void>();

  worker.projectSettings.installation = async () => ({
    ready: true,
    details: {},
  });

  const signIn = vi.fn(() => global.promise);

  readiness.mockImplementation(async (_?: unknown, repository?: string) => {
    if (!repository) await signIn();

    return { ready: !!repository, details: {} };
  });

  worker.models = async () => [choice("local")];

  const read = () => c.availableWorkers("alice", request.repository, "display");
  expect((await read())[0]?.readiness?.ready).toBe(true);
  expect(signIn).toHaveBeenCalledOnce();

  expect(await ui("get_settings", { catalog: "omit" })).toHaveProperty(
    "values",
  );

  expect(await submit(await ask())).toMatchObject({ status: "queued" });
  const [approved] = await c.availableWorkers("alice", request.repository);
  expect(approved?.models).toEqual([choice("local")]);
  global.resolve();
  await c.availableWorkers("alice");
  expect((await read())[0]?.models).toEqual(approved?.models);
  await updateApproval(null);
  const [revoked] = await read();
  expect(revoked?.models).toBeUndefined();
  expect(revoked?.readiness?.ready).toBe(true);
  expect(signIn).toHaveBeenCalledOnce();
});

test("a cold form receives each global list independently and follows one approval", async () => {
  const { c, worker, request, ask, submit, updateApproval, ui, start } =
    await manualReview();

  const slow = Promise.withResolvers<ReturnType<typeof choice>[]>();
  const models = vi.fn(() => slow.promise);

  c.providers.set(
    "codex",
    Object.assign(new PromptRecorder(), {
      id: "codex",
      models,
      projectSettings: claudeProjectSettings(() => {}),
    }),
  );

  worker.models = async (_?: unknown, repository?: string) => [
    choice(repository ? "claude-project" : "claude-global"),
  ];

  const lists = async () =>
    (await c.availableWorkers("alice", request.repository, "display")).map(
      (w) => w.models?.[0]?.value,
    );

  await lists();
  await until(() => c.catalogs.revision > 0);
  expect(await lists()).toEqual(["claude-global", undefined]);
  expect(await submit(await ask())).toMatchObject({ status: "queued" });
  await lists();
  await until(() => c.catalogs.revision > 1);
  expect(await lists()).toEqual(["claude-project", undefined]);
  slow.resolve([choice("codex-global")]);
  await until(() => c.catalogs.revision > 2);
  expect(await lists()).toEqual(["claude-project", "codex-global"]);
  await updateApproval(null);
  expect(await lists()).toEqual(["claude-global", "codex-global"]);

  const task = await start({ provider: undefined, model: "claude-global" });
  expect(task.provider).toBe("claude");

  expect(await ui("get_settings", {})).toMatchObject({
    section_input: {
      catalogs: [
        { provider: "claude", models: [choice("claude-global")] },
        { provider: "codex", models: [choice("codex-global")] },
      ],
    },
  });

  expect(models).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    undefined,
    false,
  );
});

test("standing delegation checks every task and live settings even for cancellation", async () => {
  const { c, start, get } = await projectReview();

  const select = (decider: string) =>
    c.settings.update("alice", { set: { approvals: { decider } } }, testHost);

  select("parent_agent");
  const one = await start();

  const two = await start({
    provider_options: { claude: { approval_decider: "user" } },
  });

  const cancel = (...tasks: Task[]) =>
    c.reviews.answer(
      "alice",
      { action: "cancel", requests: tasks.map(waitingRequest) },
      "parent",
    );

  await expect(cancel(one, two)).rejects.toThrow(/user decision/);
  expect(get(one.id).status).toBe("waiting");
  select("user");

  expect(await cancel(one)).toMatchObject({
    confirmation_required: { answer: { action: "cancel" } },
  });

  expect(get(one.id).status).toBe("waiting");
  select("parent_agent");
  await cancel(one);
  expect(get(two.id).status).toBe("waiting");
});

test("project consent covers one request without changing the decision maker", async () => {
  const { c, start, get, ui, approvals, updateApproval } =
    await projectReview();

  const one = await start();
  const two = await start();

  const parent = (name: string, args: unknown) =>
    callTool(c, "alice", name, args, testHost);

  const request = waitingRequest(one);
  const answer = { requests: [request], action: "allow", servers: false };
  const response = { ...answer, type: "project_review" };

  const wait = {
    pending_response: {
      ...request,
      type: "project_review",
      decision_maker: "user",
      actions: ["allow", "cancel"],
    },
  };

  for (const name of ["list_messages", "get_task"]) {
    expect(await parent(name, { task_id: one.id })).toMatchObject(wait);
  }

  for (const invalid of [
    answer,
    { ...response, approved: true },
    { ...response, user_confirmed: true },
    { ...request, approved: true },
    { ...request, type: "permission", approved: true },
    { ...response, requests: [request, waitingRequest(two)] },
  ]) {
    await expect(parent("respond", invalid)).rejects.toThrow();
  }

  const approve = {
    type: "project_review",
    requests: [request],
    action: "allow",
  };

  expect(await parent("respond", approve)).toMatchObject({
    confirmation_required: { answer: { ...answer, servers: true } },
  });

  expect(await parent("respond", response)).toMatchObject({
    confirmation_required: { answer },
  });

  await ui("app_set_review_servers", { requests: [request], servers: false });

  expect(await parent("respond", approve)).toMatchObject({
    confirmation_required: { answer },
  });

  expect(approvals()).toEqual([]);
  await ui("app_answer_project_review", answer);
  await until(() => get(one.id).status === "completed");

  expect(get(one.id)).toMatchObject({
    turn: 1,
    provider_options: { claude: { approval_decider: "user" } },
  });

  expect(get(two.id).turn).toBe(0);
  expect(c.settings.shared("alice").approvals.decider).toBe("user");
  await expect(parent("respond", response)).rejects.toThrow();
  await updateApproval(null);

  c.settings.update(
    "alice",
    { set: { approvals: { decider: "parent_agent" } } },
    testHost,
  );

  for (const servers of [true, false]) {
    let delegated = await start();

    if (!servers) {
      await ui("app_set_review_servers", {
        requests: [waitingRequest(delegated)],
        servers,
      });

      // A later task joins the unchecked card but can be approved on its own.
      delegated = await start();
      const requests = [waitingRequest(delegated)];

      expect(await parent("get_task", { task_id: delegated.id })).toMatchObject(
        {
          project_review: { servers_off: true },
        },
      );

      await expect(
        parent("respond", {
          type: "project_review",
          action: "allow",
          requests,
          servers: true,
        }),
      ).rejects.toThrow(/offered/);
    }

    await parent("respond", {
      type: "project_review",
      action: "allow",
      requests: [waitingRequest(delegated)],
    });

    await until(() => get(delegated.id).status === "completed");
    expect(get(delegated.id).project_scope?.servers).toBe(servers);
    await updateApproval(null);
  }
});

test("a manual task can confirm a follow-up in the host without delegating it", async () => {
  const { c, ask, submit, updateApproval, get } = await manualReview();

  c.settings.update(
    "alice",
    { set: { approvals: { decider: "parent_agent" } } },
    testHost,
  );

  const { id } = z.object({ id: z.string() }).parse(await submit(await ask()));
  await until(() => get(id).status === "completed");

  expect(get(id).provider_options?.claude).toMatchObject({
    approval_decider: "parent_agent",
  });

  await updateApproval(null);
  await c.send("alice", id, "Continue", "user");

  const answer = {
    requests: [waitingRequest(get(id))],
    action: "allow",
    servers: false,
  };

  expect(
    await callTool(
      c,
      "alice",
      "respond",
      { type: "project_review", ...answer },
      testHost,
    ),
  ).toMatchObject({ confirmation_required: { answer } });

  expect(get(id).turn).toBe(1);
});
