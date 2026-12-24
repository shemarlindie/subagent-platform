import assert from "node:assert/strict";

import { test } from "vitest";

import { testHost } from "../../../../tests/support/helpers.ts";
import {
  type RunContext,
  type TurnOutput,
} from "../../../core/service/features/providers/types.ts";
import { Settings } from "../../../core/service/features/settings/settings.ts";
import {
  latestReply,
  pendingInput,
  TestProvider,
  until,
} from "../../../core/service/features/tasks/runtime/control-test-harness.ts";
import { settingPaths } from "../../../core/shared/settings/settings-schema.ts";
import type { Task } from "../../../core/shared/tasks/model.ts";
import { setupClaudePermissions } from "../service/configuration/permissions-test-harness.ts";
import {
  claudeOverrideDefaults,
  claudePermissionModes,
  resolveClaudePolicy,
} from "./permissions.ts";
import { readClaudeTaskOptions as taskOptions } from "./task-options.ts";

const withClaudeOptions = (
  input: Record<string, unknown>,
  options: Record<string, unknown>,
) => ({
  ...input,
  provider_options: { claude: options },
});

test("settings default to Auto, expose only SDK permission modes, persist overrides, and require user authority", async () => {
  const { c, store } = await setupClaudePermissions();
  const settings = c.settings;

  assert.equal(
    settings.values("alice", testHost).providers.claude?.permission_mode,
    "auto",
  );

  const { schema, values } = settings.read("alice", testHost);

  const property = (path: string) =>
    path
      .split(".")
      .reduce<Record<string, unknown> | undefined>(
        (node, key) =>
          (node?.properties as Record<string, Record<string, unknown>>)?.[key],
        schema,
      );

  assert.deepEqual(
    property("providers.claude.permission_mode")?.enum,
    claudePermissionModes,
  );

  assert.equal(property("providers")?.userOnly, true);

  for (const path of settingPaths(values)) {
    assert.ok(property(path), `${path} needs a host schema property`);
  }

  settings.update(
    "alice",
    {
      set: {
        providers: { claude: { permission_mode: "dontAsk" } },
        approvals: { decider: "parent_agent" },
      },
    },
    testHost,
  );

  const reloaded = new Settings(store.database, () => ["claude"]);

  assert.equal(
    reloaded.values("alice", testHost).providers.claude?.permission_mode,
    "dontAsk",
  );

  assert.equal(
    reloaded.values("alice", testHost).approvals.decider,
    "parent_agent",
  );

  assert.equal(
    reloaded.values("bob", testHost).providers.claude?.permission_mode,
    "auto",
  );
});

test("task-level inherit uses the saved mode", async () => {
  const { c, request } = await setupClaudePermissions();

  c.settings.update(
    "alice",
    {
      set: { providers: { claude: { permission_mode: "acceptEdits" } } },
    },
    testHost,
  );

  const task = await c.start(
    "alice",
    withClaudeOptions(request, { permission_mode: "inherit" }),
    testHost,
    "user",
  );

  assert.equal(taskOptions(task).permission_mode, "acceptEdits");
  assert.equal(taskOptions(task).permission_source, "setting");
});

test("parent cannot increase native permissions or grant itself decision authority", async () => {
  const { c, request } = await setupClaudePermissions();

  await assert.rejects(
    c.start(
      "alice",
      withClaudeOptions(request, { permission_mode: "bypassPermissions" }),
      testHost,
      "parent",
    ),
    /exceeds the user-approved native mode/,
  );

  await assert.rejects(
    c.start(
      "alice",
      withClaudeOptions(request, { approval_decider: "parent_agent" }),
      testHost,
      "parent",
    ),
    /user authorization/,
  );

  c.settings.update(
    "alice",
    {
      set: { providers: { claude: { permission_mode: "default" } } },
    },
    testHost,
  );

  await assert.rejects(
    c.start(
      "alice",
      withClaudeOptions(request, { permission_mode: "acceptEdits" }),
      testHost,
      "parent",
    ),
    /exceeds the user-approved native mode/,
  );

  for (const permission_mode of ["plan", "dontAsk"]) {
    const task = await c.start(
      "alice",
      withClaudeOptions(request, { permission_mode }),
      testHost,
      "parent",
    );

    assert.equal(taskOptions(task).permission_mode, permission_mode);
    assert.equal(taskOptions(task).permission_source, "task");
  }

  const readOnlyLowerMode = await c.start(
    "alice",
    withClaudeOptions(
      { ...request, worker_profile: "reviewer" },
      { permission_mode: "dontAsk" },
    ),
    testHost,
    "parent",
  );

  assert.equal(taskOptions(readOnlyLowerMode).permission_mode, "dontAsk");

  await assert.rejects(
    c.start(
      "alice",
      withClaudeOptions(
        { ...request, worker_profile: "reviewer" },
        { permission_mode: "auto" },
      ),
      testHost,
      "parent",
    ),
    /exceeds the user-approved native mode/,
  );

  c.settings.update(
    "alice",
    {
      set: {
        providers: { claude: { permission_mode: "bypassPermissions" } },
        approvals: { decider: "parent_agent" },
      },
    },
    testHost,
  );

  const approved = await c.start(
    "alice",
    withClaudeOptions(request, {
      permission_mode: "auto",
      approval_decider: "parent_agent",
    }),
    testHost,
    "parent",
  );

  assert.equal(taskOptions(approved).permission_mode, "auto");
  assert.equal(taskOptions(approved).approval_decider, "parent_agent");
});

class PromptProvider extends TestProvider {
  override async run(ctx: RunContext): Promise<TurnOutput> {
    const answer = await ctx.input(
      "Write",
      { file_path: "README.md" },
      ctx.signal,
    );

    return {
      reply: JSON.stringify(answer),
    };
  }
}

test("new Claude tasks require native permission and decision fields", async () => {
  const { c, request } = await setupClaudePermissions();

  for (const approval_mode of [
    "ask_user",
    "parent_agent",
    "auto_approve",
    "deny",
  ]) {
    await assert.rejects(
      c.start("alice", { ...request, approval_mode }, testHost),
      /Claude uses permission_mode and approval_decider/,
    );
  }

  const task = await c.start(
    "alice",
    withClaudeOptions(request, {
      permission_mode: "dontAsk",
      approval_decider: "parent_agent",
    }),
    testHost,
  );

  assert.equal(taskOptions(task).permission_mode, "dontAsk");
  assert.equal(taskOptions(task).approval_decider, "parent_agent");
});

test("persisted Claude tasks retain native approval routing", async () => {
  const { c, store, request } = await setupClaudePermissions(
    new PromptProvider(),
  );

  for (const [nativeDecider, parentAllowed] of [
    ["parent_agent", true],
    ["user", false],
  ] as const) {
    const task = await c.start(
      "alice",
      withClaudeOptions(request, {
        permission_mode: "default",
        approval_decider: nativeDecider,
      }),
      testHost,
    );

    await until(() => !!store.get(task.id, "alice").pending_input);
    const persisted = store.get(task.id, "alice");
    store.save(persisted);
    const pending = pendingInput(store, task.id);

    if (!parentAllowed) {
      for (const approved of [true, false]) {
        assert.throws(
          () =>
            c.input(
              "alice",
              task.id,
              pending.id,
              approved,
              undefined,
              undefined,
              "parent",
            ),
          /requires user approval/,
        );
      }

      assert.equal(store.get(task.id, "alice").pending_input?.id, pending.id);
    }

    c.input(
      "alice",
      task.id,
      pending.id,
      false,
      undefined,
      undefined,
      parentAllowed ? "parent" : "user",
    );

    await until(() => store.get(task.id, "alice").status === "completed");

    assert.equal(JSON.parse(latestReply(store, task.id)).approved, false);
  }
});

test("native unresolved approvals honor their decision setting independently of execution defaults", async () => {
  const { c, store, request } = await setupClaudePermissions(
    new PromptProvider(),
  );

  c.settings.update(
    "alice",
    {
      set: {
        approvals: { execution_mode: "auto_approve", decider: "user" },
        providers: { claude: { permission_mode: "default" } },
      },
    },
    testHost,
  );

  const task = await c.start("alice", request, testHost);
  await until(() => !!store.get(task.id, "alice").pending_input);
  const pending = pendingInput(store, task.id);
  assert.equal(pending.tool, "Write");

  assert.throws(
    () =>
      c.input(
        "alice",
        task.id,
        pending.id,
        true,
        undefined,
        undefined,
        "parent",
      ),
    /requires user approval/,
  );

  c.input("alice", task.id, pending.id, true, undefined, undefined, "user");
  await until(() => store.get(task.id, "alice").status === "completed");

  c.settings.update(
    "alice",
    {
      set: { approvals: { decider: "parent_agent" } },
    },
    testHost,
  );

  const delegated = await c.start("alice", request, testHost, "parent");
  await until(() => !!store.get(delegated.id, "alice").pending_input);
  const delegatedPending = pendingInput(store, delegated.id);

  c.input(
    "alice",
    delegated.id,
    delegatedPending.id,
    false,
    undefined,
    "Parent declined",
    "parent",
  );

  await until(() => store.get(delegated.id, "alice").status === "completed");

  assert.equal(JSON.parse(latestReply(store, delegated.id)).approved, false);
});

test("Claude tasks keep their session settings, and read-only profiles start in plan mode", async () => {
  const { c, store, request } = await setupClaudePermissions();

  c.settings.update(
    "alice",
    {
      set: {
        providers: {
          claude: {
            sandbox: true,
            subagents: false,
            claude_code_settings: false,
            user_mcp: false,
          },
        },
      },
    },
    testHost,
  );

  // Provider-owned resolved settings cannot be supplied by the caller.
  await assert.rejects(
    c.start(
      "alice",
      withClaudeOptions(request, {
        claude_policy: resolveClaudePolicy(claudeOverrideDefaults),
      }),
      testHost,
      "parent",
    ),
    /Unrecognized key/,
  );

  const write = await c.start("alice", request, testHost, "parent");

  assert.deepEqual(taskOptions(store.get(write.id, "alice")).claude_policy, {
    sandbox: true,
    subagents: false,
    claude_code_settings: false,
    user_mcp: false,
  });

  const review = await c.start(
    "alice",
    {
      ...request,
      worker_profile: "reviewer",
    },
    testHost,
  );

  assert.equal(taskOptions(review).permission_mode, "plan");

  // A later settings change does not alter started tasks.
  c.settings.update(
    "alice",
    {
      set: {
        providers: {
          claude: {
            sandbox: false,
            claude_code_settings: true,
            user_mcp: true,
          },
        },
      },
    },
    testHost,
  );

  assert.deepEqual(taskOptions(store.get(write.id, "alice")).claude_policy, {
    sandbox: true,
    subagents: false,
    claude_code_settings: false,
    user_mcp: false,
  });

  const bob = await c.start("bob", request, testHost);

  assert.deepEqual(
    taskOptions(bob).claude_policy,
    resolveClaudePolicy(claudeOverrideDefaults),
  );
});

test("a task's sandbox option overrides the setting, and only the user can turn it off", async () => {
  const { c, request } = await setupClaudePermissions();
  const sandbox = (task: Task) => taskOptions(task).claude_policy.sandbox;

  const on = await c.start(
    "alice",
    withClaudeOptions(request, { sandbox: true }),
    testHost,
    "parent",
  );

  assert.equal(sandbox(on), true);

  assert.equal(
    sandbox(await c.start("alice", request, testHost, "parent")),
    false,
  );

  c.settings.update(
    "alice",
    {
      set: { providers: { claude: { sandbox: true } } },
    },
    testHost,
  );

  assert.equal(
    sandbox(await c.start("alice", request, testHost, "parent")),
    true,
  );

  await assert.rejects(
    c.start(
      "alice",
      withClaudeOptions(request, { sandbox: false }),
      testHost,
      "parent",
    ),
    /Only the user can turn off the sandbox/,
  );

  const off = await c.start(
    "alice",
    withClaudeOptions(request, { sandbox: false }),
    testHost,
  );

  assert.equal(sandbox(off), false);
});
