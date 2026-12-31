import assert from "node:assert/strict";
import { symlink, unlink } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { expect, test, vi, type TestContext } from "vitest";
import * as z from "zod";

import { Projects } from "../../../src/core/service/features/projects/projects.ts";
import {
  eventData,
  PromptRecorder,
  until,
} from "../../../src/core/service/features/tasks/runtime/control-test-harness.ts";
import { git } from "../../../src/core/service/features/workspaces/git.ts";
import { Auth } from "../../../src/core/service/platform/server/auth.ts";
import { callTool } from "../../../src/core/service/platform/server/tools.ts";
import { projectReview as reviewSchema } from "../../../src/core/shared/projects/project-review.ts";
import type {
  ApprovalDecider,
  Task,
} from "../../../src/core/shared/tasks/model.ts";
import { claudeCodeHost } from "../../../src/hosts/claude-code/service/host.ts";
import { codexHost } from "../../../src/hosts/codex/service/host.ts";
import { setupClaudePermissions } from "../../../src/providers/claude/service/configuration/permissions-test-harness.ts";
import { claudeProjectSettings } from "../../../src/providers/claude/service/configuration/project-settings.ts";
import { testDirectory, testHost } from "../../support/helpers.ts";
import { copyCommittedRepository } from "../../support/repository-test-harness.ts";
import { proxy } from "../../support/stdio.ts";
import { serveBuiltPanel } from "../http/http-test-harness.ts";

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

  const parent = (name: string, args: unknown) =>
    callTool(c, "alice", name, args, testHost);

  const select = (decider: ApprovalDecider) =>
    c.settings.update("alice", { set: { approvals: { decider } } }, testHost);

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

  async function linked(repository = join(request.repository, "..", "linked")) {
    await git(request.repository, ["worktree", "add", "--detach", repository]);

    return repository;
  }

  async function completedTask(repository = request.repository) {
    const { id } = await start({ repository });
    await answer(group(), false);
    await until(() => get(id).status === "completed");

    return id;
  }

  async function followUp(id: string, text: string) {
    const { turn } = get(id);
    const { task } = await c.send("alice", id, text, "user");
    expect(task.project_review).toBeUndefined();
    await until(() => get(id).turn > turn && get(id).status === "completed");

    return get(id).project_scope;
  }

  return {
    c,
    store,
    request,
    followUp,
    anotherCheckout,
    linked,
    completedTask,
    worker,
    readiness,
    projects,
    approvals,
    updateApproval,
    parent,
    select,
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
    { directory: pathToFileURL(request.repository).href },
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
  const { c, store, start, get, readiness, approvals, ui, parent } =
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
    await parent("list_messages", { task_id, wait_seconds: 1 }),
  ).toMatchObject({
    status: "waiting",
    turn: 0,
    running: false,
    waiting_reason: "Waiting for project approval",
    pending_response: {
      ...request,
      type: "project_review",
      decision_maker: "user",
      actions: ["allow", "cancel"],
    },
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
    ui("app_respond", {
      type: "project_review",
      action: "cancel",
      requests: [request],
    });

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
  const sibling = await start({ repository: await flow.linked() });
  expect(group.tasks.map((t) => t.task_id).sort()).toEqual([a.id, b.id].sort());
  expect(c.reviews.list("alice", "another")[0]?.tasks).toHaveLength(1);
  expect(c.reviews.list("bob")).toEqual([]);

  const tool = "app_respond";
  const requests = [waitingRequest(a), waitingRequest(b)];

  const args = {
    type: "project_review",
    requests,
    action: "allow",
    servers: true,
  };

  await expect(callTool(c, "alice", tool, args, testHost)).rejects.toThrow(
    /user interface/,
  );

  await expect(
    callTool(c, "bob", tool, args, testHost, "user"),
  ).rejects.toThrow();

  await expect(
    ui(tool, { type: "project_review", requests, action: "allow" }),
  ).rejects.toThrow();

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
  expect(get(sibling.id).project_review?.kind).toBe("continue");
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
      { directory },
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
  const flow = await projectReview();
  const { c, projects, request, group, answer, approvals, readiness } = flow;
  const repository = await flow.linked();
  await projects.register(repository);
  const { id } = await flow.start({ repository });

  for (const path of [repository, request.repository]) {
    const stale = group();
    projects.remove(path);
    await projects.register(path);
    await answer(stale);
    expect(flow.get(id).project_review?.kind, path).toBe("retry");
    await answer();
  }

  const settings = group();
  expect(settings).toMatchObject({ repository, source: request.repository });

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
  projects.remove(request.repository);
  expect(approvals()).toEqual([]);
});

test("re-registering a project invalidates both the old prompt and Undo", async () => {
  const flow = await projectReview();
  const { request, projects, ui, readiness, start, approvals, answer } = flow;
  const { id } = await start();
  const review = flow.group();
  const stale = projects.remove(request.repository);
  const replacement = await projects.register(request.repository);
  await answer(review);
  expect(flow.get(id).project_review?.kind).toBe("retry");
  await answer();
  await answer();
  await until(() => flow.get(id).status === "completed");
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
  const { store, get, worker, followUp } = flow;
  const id = await flow.completedTask();

  const [old] = flow.approvals();
  assert.ok(old);
  await flow.updateApproval(true);

  await expect(flow.updateApproval(null, old)).rejects.toThrow(/changed/);

  await followUp(id, "Use the new servers");
  expect(eventData(store, id, "task.session_started")).toEqual([]);
  await flow.updateApproval(false);

  expect(await followUp(id, "Use local files")).toMatchObject({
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
  await followUp(id, "Keep going");
  const recovered = worker.prompts.at(-1);
  expect(recovered).toContain("Use local files");
  expect(recovered).toContain("Keep going");
  expect(recovered).not.toContain("Use the new servers");
  expect(recovered).not.toContain(flow.request.description);
});

test("a manual follow-up still needs confirmation under Parent agent and cancellation preserves the previous turn", async () => {
  const flow = await manualReview();
  const { c, get, select, ask, submit, parent } = flow;
  select("parent_agent");

  const { id } = z.object({ id: z.string() }).parse(await submit(await ask()));
  await until(() => get(id).status === "completed");

  expect(get(id).provider_options?.claude).toMatchObject({
    approval_decider: "parent_agent",
  });

  const previous = get(id).session_id;
  await flow.updateApproval(null);
  await c.send("alice", id, "Never send this", "user");

  expect(get(id)).toMatchObject({
    status: "waiting",
    turn: 1,
    session_id: previous,
  });

  const requests = [waitingRequest(get(id))];
  const answer = { requests, action: "allow", servers: false };

  expect(
    await parent("respond", { type: "project_review", ...answer }),
  ).toMatchObject({
    confirmation_required: { answer },
  });

  await c.reviews.answer("alice", { requests, action: "cancel" });

  expect(flow.approvals()).toEqual([]);
  await c.send("alice", id, "New instruction", "user");
  await flow.answer();
  await until(() => get(id).status === "completed");
  expect(flow.worker.prompts[1]).toBe("New instruction");
});

test("archiving with stop reports cancelled approvals and leaves out a task whose approval was being answered", async () => {
  const flow = await projectReview();
  const { c, start } = flow;
  const followUp = await flow.completedTask();
  await flow.updateApproval(null);
  const sent = await c.send("alice", followUp, "Continue", "user");
  const first = await start();
  const answered = await start({ repository: await flow.anotherCheckout() });
  const cancel = Promise.withResolvers<boolean>();

  vi.spyOn(c.taskData, "discard").mockImplementationOnce(() => cancel.promise);

  const review = c.reviews
    .list("alice")
    .find(({ tasks }) => tasks.some((task) => task.task_id === answered.id));

  // The approved start waits for a worker, so stopping it leaves its turn number as it was.
  c.concurrency = 0;
  const answering = flow.answer(review);

  try {
    const ids = [followUp, first.id, answered.id];
    const archiving = c.archives.set("alice", ids, true, true);
    await answering;
    await c.interrupt("alice", answered.id);
    cancel.resolve(true);
    const result = await archiving;
    const request = "Allow Claude project settings?";

    // The follow-up's first turn had ended, and no turn had started for the other.
    expect(result).toMatchObject({
      task_ids: [followUp, first.id],
      skipped: [{ task_id: answered.id, reason: "changed" }],
    });

    expect(result.stopped).toEqual([
      {
        task_id: followUp,
        status: "waiting",
        request,
        messages: [
          { message_id: sent.message_id, from: "user", message: "Continue" },
        ],
      },
      { task_id: first.id, status: "waiting", request, messages: [] },
    ]);
  } finally {
    cancel.resolve(true);
    await answering;
  }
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

  // The settings page opens with the lists that are ready.
  expect(await ui("app_get_settings", {})).toMatchObject({
    section_input: {
      catalogs: [
        { provider: "claude", models: [choice("claude-global")] },
        { provider: "codex", models: undefined },
      ],
    },
  });

  slow.resolve([choice("codex-global")]);
  await until(() => c.catalogs.revision > 2);
  expect(await lists()).toEqual(["claude-project", "codex-global"]);
  await updateApproval(null);
  expect(await lists()).toEqual(["claude-global", "codex-global"]);

  const task = await start({ provider: undefined, model: "claude-global" });
  expect(task.provider).toBe("claude");

  expect(models).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    undefined,
    false,
  );
});

test("standing delegation checks every task and live settings even for cancellation", async () => {
  const { c, start, get, select } = await projectReview();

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
  expect(get(one.id).status).toBe("interrupted");
  expect(get(two.id).status).toBe("waiting");
});

const accessRequest = z.object({
  pending_response: z.object({
    type: z.literal("project_access"),
    request_id: z.string(),
  }),
});

test("project access follows the current decision maker and never starts or trusts the worker", async () => {
  const { c, request, projects, select, parent, store, approvals } =
    await projectReview();

  projects.remove(request.repository);
  select("parent_agent");

  const ask = async () => {
    const start = await parent("start_task", request);

    expect(start).toMatchObject({
      pending_response: { decision_maker: "parent_agent" },
    });

    return { ...accessRequest.parse(start).pending_response, approved: true };
  };

  const cancelled = await ask();
  const approving = parent("respond", cancelled);
  await parent("respond", { ...cancelled, approved: false });
  await expect(approving).rejects.toThrow(/approval changed/);
  await expect(parent("respond", cancelled)).rejects.toThrow(/stale/);

  const answer = await ask();

  await expect(callTool(c, "bob", "respond", answer, testHost)).rejects.toThrow(
    /stale/,
  );

  await expect(
    callTool(c, "alice", "respond", answer, claudeCodeHost),
  ).rejects.toThrow(/stale/);

  select("user");

  expect(await parent("respond", answer)).toMatchObject({
    confirmation_required: { answer },
  });

  expect(projects.list()).toEqual([]);

  select("parent_agent");
  await parent("respond", answer);
  await expect(parent("respond", answer)).rejects.toThrow(/stale/);
  expect(store.all()).toEqual([]);

  expect(await parent("start_task", request)).toMatchObject({
    pending_response: { type: "project_review" },
  });

  expect(store.all()).toHaveLength(1);
  expect(approvals()).toEqual([]);
});

async function reviewProxy(t: TestContext) {
  const flow = await projectReview();
  const auth = new Auth("test-token", "alice");

  const url = await serveBuiltPanel(t, flow.c, auth, [
    codexHost,
    claudeCodeHost,
  ]);

  const { client } = await proxy(
    t,
    { data: await testDirectory(t, "review-") },
    {
      CLAUDE_PROJECT_DIR: flow.request.repository,
      SUBAGENT_PLATFORM_URL: url,
      SUBAGENT_PLATFORM_TOKEN: auth.token,
    },
    "dist/claude-code-stdio.js",
  );

  return { ...flow, client };
}

test("Claude confirms the exact new project through the host before retrying", async (t) => {
  const { request, projects, client, store } = await reviewProxy(t);
  const repository = join(request.repository, "..", "new project");
  await copyCommittedRepository(repository);

  const start = () =>
    client.callTool({
      name: "start_task",
      arguments: { ...request, repository },
    });

  const { result } = z
    .object({ result: accessRequest })
    .parse((await start()).structuredContent);

  const respond = () =>
    client.callTool({
      name: "respond",
      arguments: { ...result.pending_response, approved: true },
    });

  client.setRequestHandler(ElicitRequestSchema, async () => ({
    action: "decline",
  }));

  expect((await respond()).content).toMatchObject([
    { text: expect.stringContaining("open_panel") },
  ]);

  expect(projects.registeredKind(repository)).toBeUndefined();

  client.setRequestHandler(ElicitRequestSchema, async ({ params }) => {
    expect(params.message).toContain(JSON.stringify(repository));

    return { action: "accept", content: { confirm: true } };
  });

  expect((await respond()).isError).toBeFalsy();
  expect(store.all()).toEqual([]);

  expect((await start()).structuredContent).toMatchObject({
    result: { repository, pending_response: { type: "project_review" } },
  });

  expect(store.all()).toHaveLength(1);
});

test("the proxy accepts only a confirmed, current project decision", async (t) => {
  const { c, start, get, ui, approvals, client } = await reviewProxy(t);

  const one = await start();
  const two = await start();
  const requests = [waitingRequest(one)];

  const call = {
    name: "respond",
    arguments: { type: "project_review", action: "allow", requests },
  };

  const stop = new AbortController();
  const accept = { action: "accept", content: { confirm: true } } as const;

  client.setRequestHandler(ElicitRequestSchema, async () => {
    stop.abort("Cancelled while confirming");

    return accept;
  });

  await expect(
    client.callTool(call, undefined, { signal: stop.signal }),
  ).rejects.toThrow(/Cancelled while confirming/);

  client.setRequestHandler(ElicitRequestSchema, async () => ({
    action: "accept",
    content: { confirm: false },
  }));

  expect((await client.callTool(call)).isError).toBe(true);

  client.setRequestHandler(ElicitRequestSchema, async () => {
    await ui("app_set_review_servers", { requests, servers: false });

    return accept;
  });

  expect((await client.callTool(call)).content).toMatchObject([
    { text: expect.stringMatching(/offered/) },
  ]);

  expect(approvals()).toEqual([]);

  client.setRequestHandler(ElicitRequestSchema, async ({ params }) => {
    expect(params.message).toContain(one.id);

    return accept;
  });

  expect((await client.callTool(call)).isError).toBeFalsy();
  await until(() => get(one.id).status === "completed");
  expect(get(one.id).project_scope?.servers).toBe(false);
  expect(get(two.id).turn).toBe(0);
  expect(c.settings.shared("alice").approvals.decider).toBe("user");
});

test("a later delegated task inherits the unchecked server choice", async () => {
  const { select, start, get, ui, parent } = await projectReview();
  select("parent_agent");
  const first = await start();

  await ui("app_set_review_servers", {
    requests: [waitingRequest(first)],
    servers: false,
  });

  const task = await start();

  expect(await parent("get_task", { task_id: task.id })).toMatchObject({
    pending_response: { decision_maker: "parent_agent" },
  });

  await parent("respond", {
    type: "project_review",
    action: "allow",
    requests: [waitingRequest(task)],
  });

  await until(() => get(task.id).status === "completed");
  expect(get(task.id).project_scope?.servers).toBe(false);
});

test("a worktree's own MCP choice takes precedence until revoked", async () => {
  const flow = await projectReview();
  const { projects, start, answer, followUp } = flow;
  const main = flow.request.repository;
  const repository = await flow.linked();
  await projects.register(repository);
  projects.remove(main);
  const id = await flow.completedTask(repository);
  const [own] = flow.approvals();
  assert.ok(own);

  await projects.register(main);
  await start();
  await answer();

  const before = await followUp(id, "Continue");
  expect(before).toMatchObject({ source: repository, servers: false });

  await flow.updateApproval(null, own);
  const after = await followUp(id, "Continue");
  expect(after).toMatchObject({ source: main, servers: true });
});

test("only worktrees outside task storage inherit the main checkout's approval", async () => {
  const flow = await projectReview();
  const { c, linked, start, projects, get } = flow;
  await flow.completedTask();

  const repository = await linked();
  const fresh = await start({ repository });
  await until(() => get(fresh.id).status === "completed");

  expect(get(fresh.id).project_scope).toMatchObject({
    source: flow.request.repository,
    settings: true,
    servers: false,
  });

  const managed = await linked(join(c.workspaces.root, "generated"));
  await projects.register(managed);
  const task = await start({ repository: managed });
  expect(task.project_review).toMatchObject({ kind: "allow", source: managed });

  await flow.updateApproval(null);
  expect((await start({ repository })).project_review?.kind).toBe("allow");
});
