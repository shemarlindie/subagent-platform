import assert from "node:assert/strict";
import { symlink, unlink } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test, vi } from "vitest";

import { Projects } from "../../../src/core/service/features/projects/projects.ts";
import {
  eventData,
  PromptRecorder,
  until,
} from "../../../src/core/service/features/tasks/runtime/control-test-harness.ts";
import { changeProjectApproval } from "../../../src/core/service/features/tasks/runtime/project-check.ts";
import { callTool } from "../../../src/core/service/platform/server/tools.ts";
import type { ReviewGroup } from "../../../src/core/shared/projects/project-review.ts";
import { claudeCodeHost } from "../../../src/hosts/claude-code/service/host.ts";
import { setupClaudePermissions } from "../../../src/providers/claude/service/configuration/permissions-test-harness.ts";
import { claudeProjectSettings } from "../../../src/providers/claude/service/configuration/project-settings.ts";
import { testHost } from "../../support/helpers.ts";
import { copyCommittedRepository } from "../../support/repository-test-harness.ts";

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

  const start = (fields = {}) =>
    c.start("alice", { ...request, ...fields }, testHost, "parent");

  const get = (id: string) => store.get(id, "alice");

  const group = () => {
    const [review] = c.reviews.list("alice");
    assert.ok(review);

    return review;
  };

  const answer = (review: ReviewGroup, servers = true) =>
    c.reviews.answer("alice", {
      action: review.kind,
      requests: review.tasks,
      ...(review.offer_servers && { servers }),
    });

  return {
    c,
    store,
    request,
    worker,
    readiness,
    projects,
    approvals,
    ui,
    start,
    get,
    group,
    answer,
  };
}

test("a Claude session keeps the requested alias through project review", async () => {
  const { c, projects, request, group, answer, approvals, readiness } =
    await projectReview();

  const other = join(request.repository, "..", "other");
  const path = join(request.repository, "..", "alias");
  await copyCommittedRepository(other);
  await projects.register(other);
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

test("only the user's exact group can start, even with two clients and a later request", async () => {
  const {
    c,
    store,
    request,
    readiness,
    approvals,
    projects,
    ui,
    start,
    get,
    answer,
  } = await projectReview();

  const other = join(request.repository, "..", "other");
  await copyCommittedRepository(other);
  await projects.register(other);
  const a = await start({ conversation_id: "here" });

  const b = await start({
    conversation_id: "here",
    description: "Check errors",
  });

  const d = await start({ conversation_id: "here", repository: other });

  const [group] = c.reviews
    .list("alice", "here")
    .filter((g) => g.repository === a.repository);

  assert.ok(group);
  const later = await start({ conversation_id: "another" });
  expect(group.tasks.map((t) => t.task_id).sort()).toEqual([a.id, b.id].sort());
  expect(c.reviews.list("alice", "another")[0]?.tasks).toHaveLength(1);
  expect(c.reviews.list("bob")).toEqual([]);
  expect(c.idle()).toBe(true);

  expect(a).toMatchObject({
    status: "waiting",
    turn: 0,
    runtime_ms: 0,
    project_review: { kind: "allow", offer_servers: true },
  });

  expect(a.workspace).toBeUndefined();
  expect(store.withStatus(["queued"])).toEqual([]);
  expect(store.events(a.id, "alice")).toEqual([]);

  expect(
    await callTool(
      c,
      "alice",
      "list_messages",
      { task_id: a.id, wait_seconds: 1 },
      testHost,
    ),
  ).toMatchObject({
    status: "waiting",
    turn: 0,
    running: false,
    waiting_reason: "Waiting for project approval",
  });

  expect(await c.taskModels.read(a)).toEqual([]);
  expect(await c.commands("alice", a.id)).toEqual([]);

  const requests = group.tasks.map(({ task_id, request_id }) => ({
    task_id,
    request_id,
  }));

  const args = { requests, action: "allow", servers: true };
  const tool = "app_answer_project_review";

  await expect(callTool(c, "alice", tool, args, testHost)).rejects.toThrow(
    /user interface/,
  );

  await expect(
    callTool(c, "bob", tool, args, testHost, "user"),
  ).rejects.toThrow();

  await expect(
    ui("app_submit_input", { ...requests[0], approved: true }),
  ).rejects.toThrow();

  await expect(ui(tool, { requests, action: "allow" })).rejects.toThrow();

  await expect(
    ui(tool, { ...args, requests: [...requests, ...requests] }),
  ).rejects.toThrow();

  await expect(
    ui(tool, {
      ...args,
      requests: [
        ...requests,
        { task_id: d.id, request_id: d.project_review?.id },
      ],
    }),
  ).rejects.toThrow();

  await expect(c.send("alice", a.id, "go", "parent")).rejects.toThrow(
    /Waiting/,
  );

  expect(readiness).not.toHaveBeenCalled();
  const two = await Promise.allSettled([ui(tool, args), answer(group)]);
  expect(two.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  await until(() => [a, b].every((t) => get(t.id).status === "completed"));
  expect(readiness).toHaveBeenCalledTimes(2);

  for (const t of [a, b]) {
    expect(eventData(store, t.id, "task.queued")).toHaveLength(1);
  }

  expect(approvals()).toEqual([
    expect.objectContaining({ repository: request.repository, servers: true }),
  ]);

  const [refreshed] = c.reviews.list("alice", "another");
  assert.ok(refreshed);
  expect(refreshed.kind).toBe("continue");
  expect(get(later.id)).toMatchObject({ status: "waiting", turn: 0 });

  await expect(
    ui(tool, {
      ...args,
      requests: [
        {
          task_id: later.id,
          request_id: later.project_review?.id,
        },
      ],
    }),
  ).rejects.toThrow(/changed/);

  await answer(refreshed);
  await until(() => get(later.id).status === "completed");

  const cancel = {
    action: "cancel",
    requests: [{ task_id: d.id, request_id: d.project_review?.id }],
  };

  await ui(tool, cancel);
  await expect(ui(tool, cancel)).rejects.toThrow();

  expect(get(d.id)).toMatchObject({
    turn: 0,
    runtime_ms: 0,
    status: "interrupted",
    project_cancelled: true,
  });

  await expect(c.send("alice", d.id, "again", "parent")).rejects.toThrow(
    /cancelled/,
  );

  expect(approvals()).toHaveLength(1);
});

test("a manual confirmation expires and cannot change the draft or create a task on cancel", async () => {
  const { ui, request, store, readiness, approvals } = await projectReview();
  const draft = { ...request, conversation_id: "draft" };

  const ask = async () => {
    const result = await ui("app_start_task", draft);

    assert.ok(
      result && typeof result === "object" && "project_review" in result,
    );

    const { project_review } = result;

    assert.ok(
      project_review &&
        typeof project_review === "object" &&
        "id" in project_review,
    );

    return { request_id: project_review.id, action: "allow", servers: false };
  };

  const submit = (project_answer: unknown, fields = {}) =>
    ui("app_start_task", { ...draft, ...fields, project_answer });

  const first = await ask();

  await expect(submit(first, { description: "Replacement" })).rejects.toThrow(
    /draft changed/,
  );

  expect(
    await submit({ request_id: first.request_id, action: "cancel" }),
  ).toEqual({ cancelled: true });

  await expect(submit(first)).rejects.toThrow(/expired/);
  const expired = await ask();
  const time = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(time + 16 * 60_000);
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

test("a failed write stays blocked and sign-in retry keeps the saved server choice", async () => {
  const { projects, start, group, get, answer, readiness, approvals } =
    await projectReview();

  const t = await start();

  vi.spyOn(projects.approvals, "allow").mockImplementationOnce(() => {
    throw new Error("storage unavailable");
  });

  await answer(group());

  expect(get(t.id).project_review).toMatchObject({
    kind: "retry",
    saved: false,
    error: "storage unavailable",
  });

  expect(approvals()).toEqual([]);
  expect(readiness).not.toHaveBeenCalled();
  await answer(group());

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
  await answer(group());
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
  await answer(group());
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
  await answer(group());
  expect(group().offer_servers).toBe(false);
  await answer(group());
  expect(approvals()[0]?.servers).toBe(false);
  projects.remove(request.repository, true);
  expect(approvals()).toEqual([]);
});

test("a settings-free catalog resolves a bare model without consulting an unapproved checkout", async () => {
  const { c, worker, request, start, readiness } = await projectReview();

  const models = vi.fn(async () => [
    { value: "opus", displayName: "Opus", description: "" },
  ]);

  worker.models = models;
  worker.projectSettings.independentModels = () => true;

  const bare = () => start({ provider: undefined, model: "opus" });
  await c.availableWorkers("alice", request.repository);
  await expect(bare()).rejects.toThrow("Name the worker provider");
  expect(readiness).not.toHaveBeenCalled();

  c.settings.update(
    "alice",
    { set: { providers: { claude: { claude_code_settings: false } } } },
    testHost,
  );

  await c.availableWorkers("alice", request.repository);
  expect(models).toHaveBeenCalledWith(expect.anything(), undefined, false);
  await c.availableWorkers("alice");
  expect((await bare()).provider).toBe("claude");
});

test("revoking settings during sign-in stops further discovery and hides stale results", async () => {
  const {
    c,
    request,
    worker,
    readiness,
    approvals,
    ui,
    start,
    group,
    answer,
    get,
  } = await projectReview();

  const policy = vi.fn(async () => undefined);
  worker.policy = policy;
  const models = vi.spyOn(worker, "models");

  const revoke = async () => {
    await ui("app_update_project_approval", {
      ...approvals()[0],
      servers: null,
    });

    return { ready: true, details: {} };
  };

  const t = await start({ model: "opus" });
  readiness.mockImplementationOnce(revoke);
  await answer(group());
  expect(get(t.id)).toMatchObject({ turn: 0, status: "waiting" });
  expect(policy).not.toHaveBeenCalled();

  await answer(group());
  await answer(group());
  await until(() => get(t.id).status === "completed");
  models.mockClear();
  readiness.mockImplementationOnce(revoke);
  const [status] = await c.availableWorkers("alice", request.repository);
  expect(models).not.toHaveBeenCalled();
  expect(status?.models).toBeUndefined();
});

test("slow checkouts share capacity and interrupt releases a place for another start", async () => {
  const { c, start, group, answer, get } = await projectReview();
  c.concurrency = 2;
  const release = Promise.withResolvers<void>();
  const materialize = c.workspaces.materialize.bind(c.workspaces);

  const pending = vi
    .spyOn(c.workspaces, "materialize")
    .mockImplementation(async (...args) => {
      if (args[0].workspace_strategy === "worktree") await release.promise;
      await materialize(...args);
    });

  try {
    const first = await start({ workspace_strategy: "worktree" });
    await answer(group());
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
  const { c, worker, request, start, group, answer, approvals, get } =
    await projectReview();

  vi.spyOn(worker, "run").mockRejectedValueOnce(
    new Error("Worker unavailable"),
  );

  const { id } = await start();
  await answer(group());
  await until(() => get(id).status === "failed");
  expect(get(id).session_id).toBeUndefined();
  const [saved] = approvals();
  assert.ok(saved);
  await changeProjectApproval(c, "alice", { ...saved, servers: false });
  await c.send("alice", id, "Retry", "user");
  await until(() => get(id).status === "completed");
  expect(worker.prompts[0]).toContain(request.description);
});

test("granting servers keeps the session and recovery after withdrawal replays only later turns", async () => {
  const { c, worker, start, group, answer, approvals, get, store, request } =
    await projectReview();

  const { id } = await start();
  await answer(group(), false);
  await until(() => get(id).status === "completed");

  const send = async (text: string) => {
    const turn = get(id).turn;
    await c.send("alice", id, text, "user");
    await until(() => get(id).turn > turn && get(id).status === "completed");
  };

  const servers = (enabled: boolean) => {
    const [saved] = approvals();
    assert.ok(saved);

    return changeProjectApproval(c, "alice", { ...saved, servers: enabled });
  };

  await servers(true);
  await send("Use the new servers");
  expect(eventData(store, id, "task.session_started")).toEqual([]);
  await servers(false);
  await send("Use local files");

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
  expect(recovered).not.toContain(request.description);
});

test("withdrawing server access clears the old session and cancelling a later turn discards its input", async () => {
  const { c, start, answer, group, get, approvals, worker } =
    await projectReview();

  const { id } = await start();
  await answer(group());
  await until(() => get(id).status === "completed");
  const [saved] = approvals();
  assert.ok(saved);
  await changeProjectApproval(c, "alice", { ...saved, servers: false });

  await expect(
    changeProjectApproval(c, "alice", { ...saved, servers: null }),
  ).rejects.toThrow(/changed/);

  await c.send("alice", id, "Only this instruction", "user");
  await until(() => get(id).status === "completed" && get(id).turn === 2);

  expect(get(id).project_scope).toMatchObject({
    settings: true,
    servers: false,
  });

  expect(worker.prompts[1]).toBe("Only this instruction");
  const previous = get(id).session_id;
  const [current] = approvals();
  assert.ok(current);
  await changeProjectApproval(c, "alice", { ...current, servers: null });
  await c.send("alice", id, "Never send this", "user");
  await until(() => get(id).status === "waiting");
  expect(get(id)).toMatchObject({ turn: 2, session_id: previous });

  await c.reviews.answer("alice", {
    requests: group().tasks,
    action: "cancel",
  });

  expect(approvals()).toEqual([]);
  await c.send("alice", id, "New instruction", "user");
  await until(() => get(id).status === "waiting");
  await answer(group());
  await until(() => get(id).status === "completed");
  expect(worker.prompts[2]).toBe("New instruction");
});
