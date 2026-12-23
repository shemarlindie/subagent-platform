import assert from "node:assert/strict";
import { tmpdir } from "node:os";

import type { query, resolveSettings } from "@anthropic-ai/claude-agent-sdk";
import { onTestFinished, test, vi } from "vitest";

import { fakeClaudePath } from "../../../../../tests/support/claude-cli.ts";
import { claudeOverrideDefaults } from "../../shared/permissions.ts";
import { ClaudeDiscovery } from "./discovery.ts";

const models = [{ value: "haiku", displayName: "Haiku", description: "" }];

const managedPolicy = {
  permissions: { disableBypassPermissionsMode: "disable" },
  disableAutoMode: "disable",
};

function discovery({
  policy,
  effective = policy,
  resolved = [],
  modelsAfter = 0,
  catalog = models,
  applied,
  efforts = {},
  switchFails = false,
  account = {},
  credits = true,
}: {
  policy?: object;
  /** The merged settings, which include policy. */
  effective?: object;
  resolved?: object[];
  /** How long Claude Code takes to answer, in milliseconds. */
  modelsAfter?: number;
  catalog?: { value: string; resolvedModel?: string }[];
  /** What the session reports it will run. */
  applied?: { model: string; effort: string | null };
  /** Each model's default reasoning, by model ID. */
  efforts?: Record<string, string>;
  switchFails?: boolean;
  /** What the session reports about the account's fast mode. */
  account?: object;
  /** Whether usage credits can cover a request. */
  credits?: boolean;
}) {
  let flagModel: string | undefined;

  const running = () => {
    if (!flagModel || !applied) return applied;

    const model =
      catalog.find(({ value }) => value === flagModel)?.resolvedModel ??
      flagModel;

    return { model, effort: efforts[model] ?? null };
  };

  const launch = () => ({
    applyFlagSettings: async ({ model }: { model: string }) => {
      if (switchFails) throw new Error("Session ended");
      flagModel = model;
    },
    initializationResult: () =>
      new Promise((resolve) =>
        setTimeout(() => resolve({ ...account, models: catalog }), modelsAfter),
      ),
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => ({
      rate_limits: { extra_usage: { is_enabled: credits } },
    }),
    setPermissionMode: () => {
      throw new Error("Discovery must not switch modes");
    },
    getSettings: async () => ({
      effective: effective ?? {},
      ...(applied ? { applied: running() } : {}),
      sources: [
        { source: "flagSettings", settings: {} },
        ...(policy ? [{ source: "policySettings", settings: policy }] : []),
      ],
    }),
    close: () => {},
  });

  return new ClaudeDiscovery(
    launch as unknown as typeof query,
    fakeClaudePath,
    claudeOverrideDefaults,
    (async () => ({
      effective: {},
      sources: resolved,
    })) as unknown as typeof resolveSettings,
  );
}

const blockedModes = (policy: Awaited<ReturnType<ClaudeDiscovery["policy"]>>) =>
  policy?.blocked.map((item) => item.value);

test("no policy reports nothing, so nothing reads as allowed by managed policy", async () => {
  assert.equal(await discovery({}).policy(), undefined);
});

test("discovery outlasts Claude Code's wait for a hung managed policy fetch", async () => {
  vi.useFakeTimers();

  onTestFinished(() => {
    vi.useRealTimers();
  });

  const read = discovery({ modelsAfter: 30_000 }).models();
  await vi.advanceTimersByTimeAsync(30_000);

  assert.deepEqual(await read, models);
});

test("a policy deadline preserves the catalog and closes the stalled session", async () => {
  vi.useFakeTimers();

  onTestFinished(() => {
    vi.useRealTimers();
  });

  const pending = Promise.withResolvers<never>();
  const close = vi.fn();
  let signal: AbortSignal | undefined;

  const launch = ({ options }: Parameters<typeof query>[0]) => {
    signal = options?.abortController?.signal;

    return {
      initializationResult: async () => ({ models }),
      getSettings: () => pending.promise,
      close,
    };
  };

  const catalog = new ClaudeDiscovery(
    launch as unknown as typeof query,
    fakeClaudePath,
  ).models();

  await vi.advanceTimersByTimeAsync(45_000);
  assert.deepEqual(await catalog, models);
  assert.equal(close.mock.calls.length, 1);
  assert.equal(signal?.aborted, true);
  pending.reject(new Error("Query closed after timeout"));
});

test("modes policy turns off are blocked, naming managed policy", async () => {
  const policy = await discovery({ policy: managedPolicy }).policy();

  assert.deepEqual(blockedModes(policy), ["auto", "bypassPermissions"]);

  assert.equal(policy?.blocked[0]?.reason, "Disabled by managed policy");
  assert.equal(policy?.managed, true);
});

test("auto mode turned off under permissions names managed policy", async () => {
  const policy = await discovery({
    policy: { permissions: { disableAutoMode: "disable" } },
  }).policy();

  assert.equal(policy?.blocked[0]?.reason, "Disabled by managed policy");
});

test("a mode the user's settings turn off doesn't name managed policy", async () => {
  const policy = await discovery({
    effective: { disableAutoMode: "disable" },
  }).policy();

  assert.deepEqual(policy, {
    managed: false,
    blocked: [
      {
        value: "auto",
        fallback: "default",
        reason: "Not available with your Claude Code setup",
      },
    ],
    notes: [],
  });
});

test("Bypass is blocked as root, unless Claude Code is sandboxed", async () => {
  vi.stubGlobal(
    "process",
    Object.assign(Object.create(process), { getuid: () => 0 }),
  );

  vi.stubEnv("IS_SANDBOX", "");

  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  assert.deepEqual((await discovery({}).policy())?.blocked, [
    {
      value: "bypassPermissions",
      fallback: "default",
      reason: "Not available with your Claude Code setup",
    },
  ]);

  // Claude Code only accepts this exact value.
  vi.stubEnv("IS_SANDBOX", "0");
  assert.equal((await discovery({}).policy())?.blocked.length, 1);

  vi.stubEnv("IS_SANDBOX", "1");
  assert.equal(await discovery({}).policy(), undefined);
});

test("discovery runs outside any project", async () => {
  let options: { cwd?: string } = {};

  const launch = (args: { options: typeof options }) => {
    options = args.options;

    return {
      initializationResult: async () => ({ models }),
      close: () => {},
    };
  };

  await new ClaudeDiscovery(
    launch as unknown as typeof query,
    fakeClaudePath,
    claudeOverrideDefaults,
  ).models();

  assert.equal(options.cwd, tmpdir());
});

test("a session that ends during the policy read keeps its models until a catalog retry", async () => {
  let reads = 0;

  const launch = () => ({
    initializationResult: async () => ({ models }),
    getSettings: async () => {
      reads += 1;
      if (reads === 1) throw new Error("Query closed before response received");

      return {
        effective: {},
        sources: [{ source: "policySettings", settings: managedPolicy }],
      };
    },
    close: () => {},
  });

  const reader = new ClaudeDiscovery(
    launch as unknown as typeof query,
    fakeClaudePath,
    claudeOverrideDefaults,
    (async () => ({
      effective: {},
      sources: [],
    })) as unknown as typeof resolveSettings,
  );

  const started = Date.now();
  const clock = vi.spyOn(Date, "now");
  onTestFinished(() => clock.mockRestore());
  clock.mockReturnValue(started);

  assert.deepEqual(await reader.models(), models);
  assert.equal(await reader.policy(), undefined);

  clock.mockReturnValue(started + 299_999);
  assert.equal(await reader.policy(), undefined);
  await reader.models(true);
  assert.equal((await reader.policy())?.managed, true);
});

test("policy only the session sees is the console's, and policy on this computer is the device's", async () => {
  assert.equal(
    (await discovery({ policy: managedPolicy }).policy())?.source,
    "console",
  );

  assert.equal(
    (
      await discovery({
        policy: managedPolicy,
        resolved: [{ source: "managed", policyOrigin: "file", settings: {} }],
      }).policy()
    )?.source,
    "device",
  );
});

test("the allowlist and other active policy reach the panel", async () => {
  const policy = await discovery({
    policy: {
      availableModels: ["haiku"],
      availableModelsMatch: "exact",
      allowManagedHooksOnly: true,
      allowManagedPermissionRulesOnly: true,
      permissions: { denyInsteadOfPrompting: true },
    },
  }).policy();

  assert.equal(policy?.prompts_denied, true);

  assert.deepEqual(policy?.available_models, ["haiku"]);
  assert.equal(policy?.available_models_match, "exact");

  assert.deepEqual(
    policy?.notes.map((note) => note.label),
    ["Hooks", "Permission rules"],
  );
});

/** Claude Code's catalog, whose Default describes its own default model. */
const defaultCatalog = [
  {
    value: "default",
    resolvedModel: "claude-opus-5-5",
    displayName: "Default (recommended)",
    description: "Use the default model (currently Opus 5.5)",
    supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    value: "sonnet",
    resolvedModel: "claude-sonnet-5-5",
    displayName: "Sonnet",
    description: "",
    supportedEffortLevels: ["low", "medium", "high"],
  },
];

const defaultEntry = (read: ClaudeDiscovery) =>
  read.models().then((list) => list.find(({ value }) => value === "default"));

test("the managed default model and reasoning reach the Default entry and the policy", async () => {
  const read = discovery({
    policy: {
      model: "sonnet",
      effortLevel: "medium",
      modelSettings: {
        "claude-sonnet-5-5": { effortLevel: "low", maxEffortLevel: "high" },
      },
    },
    catalog: defaultCatalog,
    applied: { model: "claude-sonnet-5-5", effort: "low" },
  });

  assert.deepEqual(await defaultEntry(read), {
    ...defaultCatalog[0],
    displayName: "Default",
    resolvedModel: "claude-sonnet-5-5",
    description:
      "Use the default model (currently Sonnet) · Set by managed policy",
    supportsEffort: undefined,
    supportedEffortLevels: ["low", "medium", "high"],
    speeds: undefined,
    resolvedSpeed: undefined,
    resolvedEffort: "low",
  });

  const policy = await read.policy();

  assert.deepEqual(policy?.default_model, {
    id: "claude-sonnet-5-5",
    name: "Sonnet",
  });

  // A model's own reasoning stays with that model.
  assert.equal(policy?.default_effort, "medium");

  assert.deepEqual(policy?.model_default_effort, {
    "claude-sonnet-5-5": "low",
  });

  assert.deepEqual(policy?.model_max_effort, { "claude-sonnet-5-5": "high" });
});

test("Claude Code's own reasoning reaches the Default entry, named Default", async () => {
  const read = discovery({
    catalog: defaultCatalog,
    applied: { model: "claude-opus-5-5", effort: "medium" },
  });

  assert.deepEqual(await defaultEntry(read), {
    ...defaultCatalog[0],
    displayName: "Default",
    resolvedEffort: "medium",
  });
});

const opus = {
  value: "opus",
  resolvedModel: "claude-opus-5-5",
  displayName: "Opus 5.5",
  description: "",
  supportedEffortLevels: ["low", "medium", "high"],
};

test("each model's own default reasoning reaches its entry", async () => {
  const read = discovery({
    catalog: [...defaultCatalog, opus],
    applied: { model: "claude-opus-5-5", effort: "low" },
    efforts: { "claude-opus-5-5": "low", "claude-sonnet-5-5": "high" },
  });

  assert.deepEqual(
    (await read.models()).map(({ resolvedEffort }) => resolvedEffort),
    ["low", "high", "low"],
  );
});

test("a session that can't switch models keeps the Default reasoning and the policy", async () => {
  const read = discovery({
    policy: { model: "sonnet" },
    catalog: [...defaultCatalog, opus],
    applied: { model: "claude-sonnet-5-5", effort: "high" },
    switchFails: true,
  });

  assert.deepEqual(
    (await read.models()).map(({ resolvedEffort }) => resolvedEffort),
    ["high", undefined, undefined],
  );

  assert.equal((await read.policy())?.default_model?.id, "claude-sonnet-5-5");
});

test("a default from the user's settings doesn't name managed policy", async () => {
  const read = discovery({
    catalog: defaultCatalog,
    applied: { model: "claude-sonnet-5-5", effort: "medium" },
  });

  assert.equal(
    (await defaultEntry(read))?.description,
    "Use the default model (currently Sonnet)",
  );
});

test("fast mode reaches the models that run it, unless something blocks it for the account", async () => {
  const catalog = [
    { value: "opus", resolvedModel: "claude-opus-5-5", supportsFastMode: true },
    // Claude Code still lists it here, and the API no longer accepts it.
    {
      value: "claude-opus-4-8",
      resolvedModel: "claude-opus-4-8",
      supportsFastMode: true,
    },
    { value: "haiku" },
  ];

  const speeds = async (account: object, credits = true) =>
    (await discovery({ catalog, account, credits }).models()).map((model) =>
      model.speeds?.map(({ id }) => id),
    );

  assert.deepEqual(await speeds({ account: {} }), [
    ["fast"],
    undefined,
    undefined,
  ]);

  assert.deepEqual(
    await speeds({ fast_mode_disabled_reason: "extra_usage_disabled" }),
    [undefined, undefined, undefined],
  );

  assert.deepEqual(await speeds({ account: {} }, false), [
    undefined,
    undefined,
    undefined,
  ]);
});
