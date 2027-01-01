import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { test, vi } from "vitest";

import { testHost } from "../../../../../../tests/support/helpers.ts";
import { claudeTaskPolicy } from "../../../../../providers/claude/service/configuration/task-policy.ts";
import { claudeMetadata } from "../../../../../providers/claude/shared/metadata.ts";
import type {
  ModelChoice,
  ProviderPolicy,
} from "../../../../shared/providers/types.ts";
import { Projects } from "../../projects/projects.ts";
import type { Provider } from "../../providers/types.ts";
import { RepositoryNotApproved } from "../../workspaces/workspace.ts";
import {
  input,
  pendingInput,
  PromptRecorder,
  setup,
  TestProvider,
  until,
} from "./control-test-harness.ts";

test("worker discovery exposes SDK metadata and falls back when discovery fails", async () => {
  const provider: Provider = new TestProvider();

  const models: ModelChoice[] = [
    {
      value: "known-model",
      displayName: "Known",
      description: "",
      supportsEffort: true,
      supportedEffortLevels: ["low", "high"],
    },
  ];

  const discover = vi.fn<NonNullable<Provider["models"]>>(async () => models);
  provider.models = discover;
  const { c } = await setup(provider);

  await c.availableWorkers("alice", undefined, "omit");
  assert.equal(discover.mock.calls.length, 0);
  const [worker] = await c.availableWorkers("alice", undefined, "refresh");
  assert.deepEqual(worker?.models, models);
  assert.equal(discover.mock.lastCall?.[2], true);

  provider.models = async () => {
    throw new Error("unavailable");
  };

  const [fallback] = await c.availableWorkers("alice", undefined, "refresh");
  assert.ok(fallback);
  assert.deepEqual(fallback.models, models);

  assert.match(
    fallback.model_discovery_error ?? "",
    /Model discovery unavailable/,
  );

  assert.deepEqual(fallback.profiles, worker.profiles);
  assert.deepEqual(fallback.capabilities, worker.capabilities);
});

test("discovery and effort validation use each owner's current settings", async () => {
  const provider: Provider = new TestProvider();

  provider.models = async (settings) => [
    {
      value: "configured-model",
      displayName: "Configured model",
      description: "",
      supportsEffort:
        settings?.providers.claude?.claude_code_settings === false,
    },
  ];

  const { c, repo, store } = await setup(provider);

  c.settings.update(
    "alice",
    {
      set: { providers: { claude: { claude_code_settings: false } } },
    },
    testHost,
  );

  const alice = (await c.availableWorkers("alice"))[0];
  const bob = (await c.availableWorkers("bob"))[0];
  assert.ok(alice && "models" in alice);
  assert.ok(bob && "models" in bob);
  assert.equal(alice.models?.[0]?.supportsEffort, true);
  assert.equal(bob.models?.[0]?.supportsEffort, false);

  const request = {
    ...input(repo),
    model: "configured-model",
    reasoning_effort: "high",
  };

  const task = await c.start("alice", request, testHost);
  await until(() => store.get(task.id, "alice").status === "completed");

  await assert.rejects(
    c.start("bob", request, testHost),
    /does not support high reasoning/,
  );

  c.settings.update(
    "alice",
    {
      set: { providers: { claude: { claude_code_settings: true } } },
    },
    testHost,
  );

  await assert.rejects(
    c.start("alice", request, testHost),
    /does not support high reasoning/,
  );

  assert.equal(store.all().length, 1);
});

test("discovery and start checks follow the task's project, and an unapproved folder reads outside any project", async () => {
  const provider: Provider = new TestProvider();
  const folders: (string | undefined)[] = [];

  // The project's settings choose a model without reasoning.
  provider.models = async (_settings, repository) => {
    folders.push(repository);

    return [
      {
        value: "configured-model",
        displayName: "Configured model",
        description: "",
        supportsEffort: !repository,
      },
    ];
  };

  const { c, repo, dir } = await setup(provider);
  const project = await realpath(repo);

  await c.availableWorkers("alice", repo);
  assert.equal(folders.at(-1), project);

  await c.availableWorkers("alice", join(dir, "unapproved"));
  assert.equal(folders.at(-1), undefined);

  await assert.rejects(
    c.start(
      "alice",
      {
        ...input(repo),
        model: "configured-model",
        reasoning_effort: "high",
      },
      testHost,
    ),
    /does not support high reasoning/,
  );

  assert.equal(folders.at(-1), project);
});

test("a removed project's folder isn't read for a task's commands or speeds", async () => {
  const provider: Provider = new TestProvider();
  const read = vi.fn<() => Promise<[]>>(async () => []);
  provider.commands = read;
  provider.taskModels = read;
  const { c, repo, store } = await setup(provider);
  const { id } = await c.start("alice", input(repo), testHost);
  await until(() => store.get(id, "alice").status === "completed");

  c.projects = new Projects(store.database, c.workspaces);
  await assert.rejects(c.commands("alice", id), RepositoryNotApproved);

  await assert.rejects(
    c.send("alice", id, "/review", "user"),
    RepositoryNotApproved,
  );

  await assert.rejects(c.setSpeed("alice", id, "fast"), RepositoryNotApproved);
  assert.equal(read.mock.calls.length, 0);

  await c.setSpeed("alice", id, "standard");
});

test("an unready provider blocks task starts and model discovery but stays listed", async () => {
  const provider: Provider = new TestProvider();
  let discoveries = 0;

  provider.models = async () => {
    discoveries++;

    return [];
  };

  provider.readiness = async () => ({
    ready: false,
    message: "Claude Code was not found on the service's PATH.",
    details: { supported_versions: "2.1.352+" },
  });

  const { c, store, repo } = await setup(provider);

  const [worker] = (await c.availableWorkers("alice")) as any[];
  assert.equal(worker.readiness.ready, false);
  assert.equal(worker.models, undefined);
  assert.equal(worker.model_discovery_error, undefined);
  assert.equal(discoveries, 0);

  await assert.rejects(
    c.start("alice", input(repo), testHost),
    /not found on the service/,
  );

  assert.deepEqual(store.list("alice", {}), []);

  provider.readiness = async () => ({ ready: true, details: {} });

  assert.equal(
    ((await c.availableWorkers("alice", undefined, "refresh"))[0] as any)
      .readiness.ready,
    true,
  );

  assert.equal(discoveries, 1);
});

test("known model effort metadata rejects invalid work before queueing while unknown metadata permits execution", async () => {
  const provider: Provider = new TestProvider();

  provider.models = async () => [
    {
      value: "default",
      displayName: "Runtime default",
      description: "",
      supportsEffort: false,
    },
    {
      value: "no-effort",
      displayName: "No effort",
      description: "",
      supportsEffort: false,
    },
    {
      value: "limited-effort",
      resolvedModel: "limited-effort-id",
      displayName: "Limited effort",
      description: "",
      supportedEffortLevels: ["low"],
    },
    { value: "unknown-effort", displayName: "Unknown effort", description: "" },
  ];

  const { c, store, repo } = await setup(provider);

  await assert.rejects(
    c.start("alice", { ...input(repo), reasoning_effort: "high" }, testHost),
    /does not support high reasoning/,
  );

  assert.equal(store.all().length, 0);

  for (const model of ["no-effort", "limited-effort", "limited-effort-id"]) {
    await assert.rejects(
      c.start(
        "alice",
        { ...input(repo), model, reasoning_effort: "high" },
        testHost,
      ),
      /does not support high reasoning/,
    );

    assert.equal(store.all().length, 0);
  }

  await Promise.all(
    [
      { model: "unknown-effort", reasoning_effort: "high" },
      { model: "custom-model", reasoning_effort: "high" },
      { model: "limited-effort", reasoning_effort: "low" },
    ].map(async ({ model, reasoning_effort }) => {
      const task = await c.start(
        "alice",
        {
          ...input(repo),
          model,
          reasoning_effort,
        },
        testHost,
      );

      await until(() => store.get(task.id, "alice").status === "completed");
      assert.equal(task.model, model);
    }),
  );

  provider.models = async () => {
    throw new Error("Discovery unavailable");
  };

  const unavailable = await c.start(
    "alice",
    {
      ...input(repo),
      model: "custom-model",
      reasoning_effort: "high",
    },
    testHost,
  );

  await until(() => store.get(unavailable.id, "alice").status === "completed");
});

test("Claude rejects an explicit unsupported level before review and skips a saved one without discovery", async () => {
  const provider: Provider = new TestProvider({ models: "error" });

  const inspect = vi.fn(async () => ({
    source: "project",
    settings: false,
    servers: false,
  }));

  provider.projectSettings = { inspect, apply() {}, clear() {} };
  const run = vi.spyOn(provider, "run");

  const { c, store, start } = await setupClaude(provider);

  for (const reasoning_effort of ["none", "minimal"]) {
    await assert.rejects(start({ reasoning_effort }), /Claude reasoning/);
  }

  assert.equal(inspect.mock.calls.length, 0);
  assert.equal(store.all().length, 0);
  assert.equal(run.mock.calls.length, 0);

  c.settings.update(
    "alice",
    {
      set: {
        models: {
          providers: { claude: { reasoning_effort: "none" } },
          profiles: { reviewer: { reasoning_effort: "minimal" } },
        },
      },
    },
    testHost,
  );

  for (const [request, expected] of [
    [{}, undefined],
    [{ worker_profile: "reviewer", reasoning_effort: "default" }, undefined],
    [{ reasoning_effort: "high" }, "high"],
  ] as const) {
    const task = await start(request);
    await until(() => store.get(task.id, "alice").status === "completed");
    assert.equal(task.reasoning_effort, expected);
  }

  assert.equal(run.mock.calls.length, 3);
});

test("task titles come from trimmed descriptions while workers receive full instructions", async () => {
  const provider = new PromptRecorder();
  const { c, store, repo } = await setup(provider);

  const task = await c.start(
    "alice",
    {
      ...input(repo),
      description: "  Full instructions\nwith detailed evidence.  ",
    },
    testHost,
  );

  await until(() => store.get(task.id, "alice").status === "completed");
  assert.equal(task.title, "Full instructions");

  assert.equal(task.description, "Full instructions\nwith detailed evidence.");

  assert.deepEqual(provider.prompts, [task.description]);
  assert.equal(store.get(task.id, "alice").title, task.title);
  assert.equal(store.get(task.id, "alice").description, task.description);
});

test("invalid descriptions cannot persist or execute a task", async () => {
  const provider = new TestProvider();
  let runs = 0;

  provider.run = async () => {
    runs++;
    throw new Error("Unexpected execution");
  };

  const { c, store, repo } = await setup(provider);

  const cases = [
    { description: undefined },
    { description: "" },
    { description: " \n\t " },
    { description: "x".repeat(20001) },
  ];

  for (const invalid of cases) {
    await assert.rejects(
      c.start("alice", { ...input(repo), ...invalid }, testHost),
    );

    assert.equal(store.all().length, 0);
  }

  assert.equal(runs, 0);
});

test("task tools honor defaults and explicit overrides without changing existing tasks", async () => {
  const { c, repo } = await setup();
  const { callTool } = await import("../../../platform/server/tools.ts");

  c.settings.update(
    "alice",
    {
      set: {
        task: {
          worker_profile: "reviewer",
          budget: {
            max_cost_usd: { enabled: true, amount: 3 },
          },
        },
        profiles: {
          reviewer: { instructions: "  Run the linter before replying.  " },
        },
      },
    },
    testHost,
  );

  const task: any = await callTool(
    c,
    "alice",
    "start_task",
    {
      repository: repo,
      description: "Test default merge",
      budget: { max_cost_usd: 1 },
    },
    testHost,
  );

  assert.equal(task.provider, "fixture");
  assert.equal(task.worker_profile, "reviewer");
  assert.equal(task.budget.max_cost_usd, 1);
  assert.equal(task.profile_instructions, "Run the linter before replying.");

  c.settings.update(
    "alice",
    {
      set: {
        task: {
          worker_profile: "researcher",
          budget: { max_cost_usd: { amount: 7 } },
        },
        profiles: { reviewer: { instructions: "" } },
      },
    },
    testHost,
  );

  const saved = c.store.get(task.id, "alice");
  assert.equal(saved.worker_profile, "reviewer");
  assert.equal(saved.budget.max_cost_usd, 1);
  assert.equal(saved.profile_instructions, "Run the linter before replying.");

  const other: any = await callTool(
    c,
    "bob",
    "start_task",
    {
      repository: repo,
      description: "Other owner defaults",
    },
    testHost,
  );

  assert.equal(other.worker_profile, "implementer");
  assert.equal(other.profile_instructions, undefined);
  assert.equal(other.budget.max_cost_usd, null);

  const explicit = await c.start(
    "alice",
    {
      ...input(repo),
      worker_profile: "implementer",
    },
    testHost,
  );

  assert.equal(explicit.worker_profile, "implementer");
  assert.equal(explicit.budget.max_cost_usd, 7);

  assert.equal(
    c.settings.values("alice", testHost).task.worker_profile,
    "researcher",
  );
});

test("ownership enforced across state, events and controls", async () => {
  const { c, store, repo } = await setup();
  const t = await c.start("alice", input(repo, "[input]"), testHost);
  await until(() => store.get(t.id, "alice").status === "waiting");
  assert.throws(() => store.get(t.id, "bob"));
  assert.throws(() => store.events(t.id, "bob"));
  await assert.rejects(c.interrupt("bob", t.id));
  await assert.rejects(c.send("bob", t.id, "Hi", "user"));
  await assert.rejects(c.delete("bob", t.id));
  const request = pendingInput(store, t.id);
  assert.throws(() => c.input("bob", t.id, request.id, true));
});

test("unsupported budgets and providers fail before task persistence, and an explicit null cost limit runs", async () => {
  const provider = new TestProvider();
  provider.capabilities.cost_budget = false;
  const { c, repo } = await setup(provider);

  for (const [args, error] of [
    [{ ...input(repo), budget: { max_tokens: 100 } }, /token budgets/],
    [
      { ...input(repo), provider: "claude" },
      /claude is not a supported provider\. Available ones are fixture\./,
    ],
    [
      {
        ...input(repo),
        budget: { max_cost_usd: 1 },
      },
      /does not support cost budgets/,
    ],
  ] as const) {
    await assert.rejects(c.start("alice", args, testHost), error);
  }

  assert.equal(c.store.all().length, 0);

  const task = await c.start(
    "alice",
    {
      ...input(repo),
      budget: { max_cost_usd: null },
    },
    testHost,
  );

  assert.equal(task.budget.max_cost_usd, null);
  await until(() => c.store.get(task.id, "alice").status === "completed");
  assert.equal(c.store.get(task.id, "alice").budget.max_cost_usd, null);
});

test("a task whose first event can't be written is never created", async () => {
  const { store, c, repo } = await setup();

  const heard: string[] = [];
  store.bus.on("event", (e: { type: string }) => heard.push(e.type));

  store.database.client.exec(
    "CREATE TRIGGER reject_queued BEFORE INSERT ON events WHEN NEW.type='task.queued' BEGIN SELECT RAISE(ABORT, 'event write failed'); END",
  );

  await assert.rejects(
    c.start("local", input(repo), testHost),
    /event write failed/,
  );

  assert.deepEqual(store.all(), []);
  assert.deepEqual(heard, []);
});

test("a turn queued before its project is removed fails instead of running", async () => {
  // No concurrency, so the task waits in the queue.
  const { c, repo, store } = await setup(undefined, 0);
  c.workspaces.allowedRoots = [];
  c.projects = new Projects(store.database, c.workspaces);
  const { repository } = await c.projects.register(repo);

  const queued = await c.start("owner", input(repo), testHost);
  await c.removeProject("owner", repository);
  c.concurrency = 1;
  c.schedule();

  await until(() => store.get(queued.id, "owner").status === "failed");

  assert.equal(
    store.get(queued.id, "owner").error,
    new RepositoryNotApproved(repository).message,
  );

  assert.equal(store.get(queued.id, "owner").workspace, undefined);
});

const managedPolicy: ProviderPolicy = {
  managed: true,
  blocked: [
    {
      value: "bypassPermissions",
      reason: "Disabled by managed policy",
    },
  ],
  available_models: ["haiku"],
  available_models_match: "prefix",
  notes: [],
};

/** A provider with Claude's options and the given managed policy. */
function underPolicy(
  policy: (() => Promise<ProviderPolicy | undefined>) | undefined,
  models: ModelChoice[] = [
    { value: "haiku", displayName: "Haiku", description: "" },
  ],
) {
  const provider: Provider = new TestProvider();
  provider.models = async () => models;

  if (policy) provider.policy = policy;

  return setupClaude(provider);
}

async function setupClaude(provider: Provider) {
  provider.id = "claude";
  provider.taskPolicy = claudeTaskPolicy;
  provider.metadata = claudeMetadata;

  const context = await setup(provider);

  return {
    ...context,
    start: (extra: object) =>
      context.c.start(
        "alice",
        {
          ...input(context.repo),
          provider: "claude",
          workspace_strategy: "current_repo",
          // A write profile, so tasks start in the saved mode.
          worker_profile: "implementer",
          ...extra,
        },
        testHost,
      ),
  };
}

const bypass = {
  provider_options: { claude: { permission_mode: "bypassPermissions" } },
};

test("a mode or model a request names itself fails at start when policy rules it out", async () => {
  const { start } = await underPolicy(async () => managedPolicy);

  await assert.rejects(
    start(bypass),
    /Can't use permission mode bypassPermissions: Disabled by managed policy/,
  );

  await assert.rejects(
    start({ model: "opus" }),
    /Managed policy doesn't allow this model/,
  );

  assert.equal((await start({ model: "haiku" })).model, "haiku");
});

test("a saved mode that became blocked still starts, as Claude Code falls back itself", async () => {
  const { c, start } = await underPolicy(async () => managedPolicy);

  c.settings.update(
    "alice",
    {
      set: { providers: { claude: { permission_mode: "bypassPermissions" } } },
    },
    testHost,
  );

  const task = await start({});

  assert.equal(
    task.provider_options?.claude?.permission_mode,
    "bypassPermissions",
  );
});

test("a saved effort the model can't run gives way, and one a request names fails", async () => {
  const { c, start } = await underPolicy(
    async () => managedPolicy,
    [
      {
        value: "default",
        displayName: "Default",
        description: "",
        supportedEffortLevels: ["low", "medium", "high"],
      },
    ],
  );

  c.settings.update(
    "alice",
    {
      set: {
        models: {
          providers: { claude: { model: "opus", reasoning_effort: "xhigh" } },
        },
      },
    },
    testHost,
  );

  // With the saved model that gave way, then on the default itself.
  let task = await start({});

  assert.ok(!task.model);
  assert.ok(!task.reasoning_effort);

  c.settings.update(
    "alice",
    {
      set: { models: { providers: { claude: { model: "" } } } },
    },
    testHost,
  );

  task = await start({});
  assert.ok(!task.reasoning_effort);

  await assert.rejects(
    start({ reasoning_effort: "xhigh" }),
    /does not support xhigh reasoning/,
  );
});

test("saved Claude and profile choices override the managed runtime defaults", async () => {
  const models: ModelChoice[] = [
    { value: "default", displayName: "Default", description: "" },
    { value: "opus", displayName: "Opus", description: "" },
  ];

  const managedDefaults = {
    managed: true,
    blocked: [],
    notes: [],
    default_model: { id: "claude-sonnet-5-5", name: "Sonnet" },
  };

  let policy: ProviderPolicy = managedDefaults;
  const { c, start } = await underPolicy(async () => policy, models);

  c.settings.update(
    "alice",
    {
      set: {
        models: {
          profiles: { implementer: { reasoning_effort: "high" } },
        },
      },
    },
    testHost,
  );

  // Model and reasoning apply separately.
  let task = await start({});
  assert.ok(!task.model);
  assert.equal(task.reasoning_effort, "high");

  c.settings.update(
    "alice",
    {
      set: {
        models: {
          providers: { claude: { model: "opus" } },
          profiles: { implementer: { reasoning_effort: "default" } },
        },
      },
    },
    testHost,
  );

  policy = { ...managedDefaults, default_effort: "medium" };
  task = await start({});
  assert.equal(task.model, "opus");
  assert.ok(!task.reasoning_effort);

  task = await start({ model: "opus", reasoning_effort: "xhigh" });
  assert.equal(task.model, "opus");
  assert.equal(task.reasoning_effort, "xhigh");
});

test("a reasoning level a request names above the managed cap fails, and a saved one starts", async () => {
  const { c, start } = await underPolicy(
    async () => ({
      managed: true,
      blocked: [],
      notes: [],
      max_effort: "high",
      model_max_effort: { "claude-haiku-5-5": "low" },
    }),
    [
      {
        value: "default",
        resolvedModel: "claude-opus-5-5",
        displayName: "Default",
        description: "",
      },
      {
        value: "haiku",
        resolvedModel: "claude-haiku-5-5",
        displayName: "Haiku",
        description: "",
      },
    ],
  );

  await assert.rejects(
    start({ reasoning_effort: "xhigh" }),
    /Managed policy limits reasoning to High/,
  );

  // The model's own cap applies.
  await assert.rejects(
    start({ model: "haiku", reasoning_effort: "medium" }),
    /limits reasoning to Low/,
  );

  c.settings.update(
    "alice",
    {
      set: { models: { providers: { claude: { reasoning_effort: "xhigh" } } } },
    },
    testHost,
  );

  assert.equal((await start({})).reasoning_effort, "xhigh");
});

test("bare models use only a unique cached catalog outside the project", async () => {
  const { c, repo } = await underPolicy(undefined);
  const claude = c.providers.get("claude");
  assert.ok(claude);

  const check = vi.fn(async () => ({ ready: true, details: {} }));
  const choice = { value: "opus", displayName: "Opus", description: "" };
  claude.readiness = check;
  claude.models = async () => [choice];
  const other: Provider = new TestProvider();
  other.readiness = check;
  c.providers.set("fixture", other);

  c.settings.update(
    "alice",
    {
      set: {
        task: { provider: "fixture" },
        models: { profiles: { implementer: { model: "opus" } } },
      },
    },
    testHost,
  );

  const { provider: _, ...request } = input(repo);

  const start = (model?: string) =>
    c.start("alice", { ...request, model }, testHost);

  await assert.rejects(start(), /Name the worker provider/);
  await assert.rejects(start("opus"), /Name the worker provider/);
  assert.equal(check.mock.calls.length, 0);

  await c.availableWorkers("alice", repo);
  await assert.rejects(start("opus"), /Name the worker provider/);
  await c.availableWorkers("alice");
  // A failed refresh keeps the last valid catalog until it expires.
  vi.spyOn(claude, "models").mockRejectedValueOnce(new Error("Offline"));
  await c.availableWorkers("alice", undefined, "refresh");
  check.mockClear();
  const task = await start();
  assert.equal(task.provider, "claude");
  assert.equal(task.model, "opus");
  assert.equal(check.mock.calls.length, 1);

  other.models = async () => [choice];
  await c.availableWorkers("alice", undefined, "refresh");
  check.mockClear();
  await assert.rejects(start(), /Name the worker provider/);

  await assert.rejects(
    c.start("alice", { ...request, repository: join(repo, "..") }, testHost),
    RepositoryNotApproved,
  );

  assert.equal(check.mock.calls.length, 0);
  assert.equal((await start("claude:opus")).provider, "claude");
  assert.equal(check.mock.calls.length, 1);
});

test("failed discovery blocks no start", async () => {
  const { start } = await underPolicy(() =>
    Promise.reject(new Error("Discovery failed")),
  );

  assert.equal((await start({ model: "opus" })).model, "opus");
  assert.ok(await start(bypass));
});
