import assert from "node:assert/strict";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import { testHost } from "../../../../../tests/support/helpers.ts";
import { until } from "../../../../../tests/support/until.ts";
import type { Control } from "../../../../core/service/features/tasks/runtime/control.ts";
import { AppServerClient } from "../runtime/app-server-client.ts";
import { CodexDiscovery } from "./discovery.ts";
import { finished, setupCodex } from "./task-start-test-harness.ts";

function answer(
  c: Control,
  id: string,
  action: "trust" | "restricted" | "retry",
) {
  const review = c.store.get(id, "alice").project_review;
  assert.ok(review);
  expect(review.kind).toBe(action);

  return c.reviews.answer("alice", {
    action,
    requests: [{ task_id: id, request_id: review.id }],
  });
}

it("preserves the session and unsent input when a new worker opens another home", async () => {
  const { c, store, provider, input, dir } = await setupCodex();

  const first = await finished(
    store,
    (await c.start("alice", input, testHost)).id,
  );

  expect(first.status, first.error).toBe("completed");
  const home = await realpath(input.repository);
  vi.stubEnv("CODEX_HOME", home);

  const requests = vi.spyOn(AppServerClient.prototype, "request");
  await c.send("alice", first.id, "Resume this review", "user");
  await until(() => store.get(first.id, "alice").status === "waiting");
  const held = store.get(first.id, "alice");

  expect(held).toMatchObject({
    status: "waiting",
    turn: 1,
    project_review: { kind: "trust", home },
    session_id: first.session_id,
    session_state_ref: first.session_state_ref,
  });

  expect(await provider.sessionDeletionStatus(held)).toMatchObject({
    available: false,
    message: expect.stringContaining(await realpath(join(dir, ".codex"))),
  });

  expect(requests.mock.calls.map(([name]) => name)).not.toContain(
    "thread/resume",
  );

  vi.stubEnv("CODEX_HOME", undefined);

  // An answer for the other home cannot write here.
  await answer(c, first.id, "trust");
  expect(store.get(first.id, "alice").project_review?.kind).toBe("retry");
  await answer(c, first.id, "retry");
  const resumed = await finished(store, first.id, 2);

  expect(resumed).toMatchObject({
    status: "completed",
    session_id: first.session_id,
  });

  const turn = requests.mock.calls.find(([method]) => method === "turn/start");
  expect(JSON.stringify(turn)).toContain("Resume this review");
});

it("keeps a restricted opening through unrelated config writes and a sign-in retry", async () => {
  const { c, store, provider, input, dir } = await setupCodex();
  await writeFile(join(dir, ".codex", "fixture-trust"), "untrusted");
  const gate = provider.projectSettings;
  assert.ok(gate);
  const inspect = gate.inspect;
  let version = 0;

  vi.spyOn(gate, "inspect").mockImplementation(async (context) => ({
    ...(await inspect(context)),
    trustVersion: String(++version),
  }));

  const { id } = await c.start("alice", input, testHost);

  vi.spyOn(provider, "readiness").mockResolvedValueOnce({
    ready: false,
    details: {},
    message: "Sign in again",
  });

  await answer(c, id, "restricted");
  expect(store.get(id, "alice").project_review?.error).toBe("Sign in again");
  await answer(c, id, "retry");
  expect((await finished(store, id)).status).toBe("completed");
});

it("keeps the last session through a failed follow-up review and a queued interrupt", async () => {
  const { c, store, provider, input, dir } = await setupCodex();
  const { id } = await c.start("alice", input, testHost);
  const first = await finished(store, id);
  assert.ok(first.session_id);

  const task = () => store.get(id, "alice");
  await writeFile(join(dir, ".codex", "fixture-trust"), "untrusted");
  await c.send("alice", id, "Check the change", "user");
  await until(() => task().status === "waiting");

  const gate = provider.projectSettings;
  assert.ok(gate);
  const inspect = gate.inspect.bind(gate);

  vi.spyOn(gate, "inspect")
    .mockImplementationOnce(inspect)
    .mockRejectedValueOnce(new Error("Settings unavailable"));

  await answer(c, id, "restricted");
  expect(task().session_id).toBe(first.session_id);
  c.concurrency = 0;
  await answer(c, id, "retry");
  expect(task().status).toBe("queued");
  await c.interrupt("alice", id);
  const stopped = task();
  expect(stopped.session_id).toBe(first.session_id);
  expect(stopped.project_scope).toEqual(first.project_scope);
  expect(stopped.replay_from_turn).toBeUndefined();

  c.concurrency = 1;
  await c.send("alice", id, "Try again", "user");
  await until(() => task().status === "waiting");
  expect(task().project_review?.kind).toBe("restricted");
});

it("assigns a new worktree chat to the Desktop project rooted at its repository", async () => {
  const { c, store, dir, input } = await setupCodex();
  const repository = await realpath(input.repository);

  await writeFile(
    join(dir, "projects.json"),
    JSON.stringify([
      { id: "other", roots: [{ path: dir }] },
      { id: "repository", roots: [{ path: repository }] },
    ]),
  );

  const requests = vi.spyOn(AppServerClient.prototype, "request");

  const task = await finished(
    store,
    (
      await c.start(
        "alice",
        { ...input, workspace_strategy: "worktree" },
        testHost,
      )
    ).id,
  );

  expect(task.status, task.error).toBe("completed");
  assert.ok(task.workspace);
  const start = requests.mock.calls.find(([name]) => name === "thread/start");

  expect(start?.[1]).toMatchObject({
    projectId: "repository",
    cwd: await realpath(task.workspace),
  });

  // Codex chooses the user's configured model provider.
  expect(start?.[1]).not.toHaveProperty("modelProvider");
});

it("runs an explicit model and lists skills during a catalog outage after readiness expires", async () => {
  const { c, store, provider, mode, input } = await setupCodex();
  await writeFile(mode, "catalog outage");
  expect((await provider.readiness()).ready).toBe(true);
  const now = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => now() + 31_000);

  const task = await c.start("alice", input, testHost);

  const completed = await finished(store, task.id);
  expect(completed.status, completed.error).toBe("completed");

  const commands = await provider.commands({ ...completed, model: "default" });
  expect(commands.map(({ name }) => name)).toContain("notebook");
  expect(await readFile(mode + ".calls", "utf8")).not.toContain("model/list");

  // A new task can recover immediately after a cached sign-in failure.
  await writeFile(mode, "signed-out");
  expect((await provider.readiness({ refresh: true })).ready).toBe(false);
  await writeFile(mode, "ready");

  const inherited = await c.start(
    "alice",
    { ...input, model: "default" },
    testHost,
  );

  expect(await finished(store, inherited.id)).toMatchObject({
    status: "completed",
    provider_options: { codex: { effective: { model: "first" } } },
  });
});

it("retries a failed default model lookup when the user retries the turn", async () => {
  const { c, store, mode, input } = await setupCodex();
  await writeFile(mode, "catalog outage");

  const { id } = await c.start(
    "alice",
    { ...input, model: "default" },
    testHost,
  );

  expect(await finished(store, id)).toMatchObject({
    status: "failed",
    retry_pending: true,
  });

  await writeFile(mode, "ready");
  c.resumeQueue("alice", id);
  const next = await finished(store, id, 2);
  expect(next.status, next.error).toBe("completed");
});

it("uses the task's saved researcher instructions across resume", async () => {
  const { c, store, input: defaults } = await setupCodex();
  const requests = vi.spyOn(AppServerClient.prototype, "request");

  const paramsFor = (method: string) =>
    requests.mock.calls
      .filter(([name]) => name === method)
      .map(([, params]) => params);

  const setInstructions = (instructions: string) =>
    c.settings.update(
      "alice",
      {
        set: { profiles: { researcher: { instructions } } },
      },
      testHost,
    );

  const input = {
    ...defaults,
    workspace_strategy: "worktree",
    worker_profile: "researcher",
    provider_options: { codex: { permission_profile: "ask" } },
    description: "Inspect the project",
  };

  async function completed(id: string, turn = 1) {
    const task = await finished(store, id, turn);
    expect(task.status, task.error ?? task.error_code).toBe("completed");

    return task;
  }

  const original = "Sign replies with the word Juniper.";
  const edited = "Sign replies with the word Cedar.";
  setInstructions(original);
  const first = await completed((await c.start("alice", input, testHost)).id);
  const start = paramsFor("thread/start")[0];
  assert.ok(first.workspace);
  expect(start?.cwd).toBe(await realpath(first.workspace));
  // The workspace profile writes only the task's visual staging folder.
  const staging = [c.visuals.folders(first.id).staging];
  expect(start?.permissions).toBe(":workspace");
  expect(start?.approvalPolicy).toBe("never");
  expect(start?.runtimeWorkspaceRoots).toEqual(staging);

  expect(start?.config).not.toHaveProperty("shell_environment_policy");
  const prompt = start?.developerInstructions;
  expect(prompt).toMatch(/^Follow the configured instructions\.\n\n/);
  expect(prompt).toContain("independent researcher");
  expect(prompt).toContain(first.workspace);
  expect(prompt).toContain("Never modify the primary checkout");
  expect(prompt).toMatch(/attach[^.]*read-only/);
  expect(prompt).toContain("request_user_input");
  expect(prompt).toContain("subx_update_plan");
  expect(String(prompt).split(original)).toEqual([expect.any(String), ""]);

  setInstructions(edited);
  // A fresh server resumes the thread with the saved instructions.
  await c.send("alice", first.id, "Continue", "user");
  const resumed = await completed(first.id, 2);

  for (const task of [first, resumed]) {
    expect(task.provider_options).toMatchObject({
      codex: {
        permission_profile: "ask",
        effective: { permission_profile: "read-only" },
      },
    });
  }

  expect(paramsFor("thread/resume")).toEqual([
    expect.objectContaining({
      threadId: first.session_id,
      permissions: ":workspace",
      runtimeWorkspaceRoots: staging,
      developerInstructions: prompt,
    }),
  ]);

  await completed((await c.start("alice", input, testHost)).id);
  const nextPrompt = paramsFor("thread/start")[1]?.developerInstructions;
  expect(nextPrompt).toContain(edited);
  expect(nextPrompt).not.toContain(original);
  const turns = JSON.stringify(paramsFor("turn/start"));
  expect(turns).not.toContain(original);
  expect(turns).not.toContain(edited);
});

it("runs a task at the speed it asks for, then at the one picked for its next turn", async () => {
  const { c, store, input } = await setupCodex();
  const requests = vi.spyOn(AppServerClient.prototype, "request");

  const tiers = () =>
    requests.mock.calls.flatMap(([method, params]) =>
      ["thread/start", "thread/resume"].includes(method)
        ? [params?.serviceTier]
        : [],
    );

  await expect(
    c.start("alice", { ...input, speed: "warp" }, testHost),
  ).rejects.toThrow(
    "Model first does not offer warp speed. It offers standard, fast, ultrafast.",
  );

  const { id } = await c.start(
    "alice",
    {
      ...input,
      workspace_strategy: "worktree",
      speed: "fast",
    },
    testHost,
  );

  // A queued task can still change the first turn's speed.
  await until(() => store.get(id, "alice").turn === 1);
  await c.setSpeed("alice", id, "standard");

  expect(await finished(store, id)).toMatchObject({
    provider_options: { codex: { speed: { speed: "fast" } } },
  });

  await c.send("alice", id, "Continue", "user");

  expect(await finished(store, id, 2)).toMatchObject({
    provider_options: { codex: { speed: { speed: "standard" } } },
  });

  expect(tiers()).toEqual(["priority", "default"]);

  // The task follows the worktree and the current project settings switch.
  const settings = (project_config: boolean) =>
    c.settings.update(
      "alice",
      { set: { providers: { codex: { project_config } } } },
      testHost,
    );

  settings(false);
  const { workspace } = store.get(id, "alice");

  const models = vi
    .spyOn(CodexDiscovery.prototype, "models")
    .mockImplementation(async (_, folder, projectConfig) =>
      folder === workspace && !projectConfig
        ? [{ value: "first", displayName: "", description: "" }]
        : [],
    );

  await expect(c.setSpeed("alice", id, "fast")).rejects.toThrow(
    "Model first does not offer fast speed. It offers standard.",
  );

  settings(true);
  models.mockRejectedValue(new Error("Offline"));
  await expect(c.setSpeed("alice", id, "fast")).rejects.toThrow("Offline");
  expect(models).toHaveBeenLastCalledWith(undefined, workspace, true);

  await expect(
    c.start("alice", { ...input, speed: "fast" }, testHost),
  ).rejects.toThrow("Offline");

  await c.setSpeed("alice", id, "standard");
  models.mockRestore();

  // Without a speed, a new thread follows the user's own Codex settings.
  await finished(store, (await c.start("alice", input, testHost)).id);
  expect(tiers().at(-1)).toBeUndefined();
});

it("lists a folder's models again after an attempt to change trust", async () => {
  const { provider, mode, input } = await setupCodex();
  const { repository } = input;

  const listed = async () =>
    (await provider.models(undefined, repository)).map(({ value }) => value);

  const before = await listed();
  await writeFile(mode, "partial catalog");
  expect(await listed()).toEqual(before);

  // Another session's change makes this version outdated.
  const { error } = await provider.folderTrust.write(
    { repository, version: "outdated", choice: "trusted" },
    () => {},
  );

  expect(error).toBeDefined();
  expect(await listed()).toEqual(["default", "first"]);
});
