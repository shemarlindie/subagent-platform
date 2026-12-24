import assert from "node:assert/strict";

import { test } from "vitest";

import { testHost } from "../../../../../tests/support/helpers.ts";
import { transferSettings } from "./settings-test-harness.ts";
import { exportSettings, importSettings } from "./settings-transfer.ts";

const exported = (settings: Record<string, unknown>, format = 2) =>
  JSON.stringify({ format, version: "0.0.0", settings });

const limits = (
  cost: { enabled?: boolean; amount?: number },
  runtime: { enabled?: boolean; amount?: number },
) => ({
  set: {
    task: { budget: { max_cost_usd: cost, max_runtime_minutes: runtime } },
  },
});

test("an export restores every saved default on another owner", () => {
  const settings = transferSettings();

  settings.update(
    "source",
    {
      set: {
        task: {
          worker_profile: "researcher",
          budget: {
            max_cost_usd: { enabled: true, amount: 12 },
            max_runtime_minutes: { enabled: false, amount: 43 },
          },
        },
        providers: {
          claude: {
            permission_mode: "acceptEdits",
            claude_code_settings: false,
            user_mcp: false,
          },
        },
      },
    },
    testHost,
  );

  const { document } = exportSettings(settings, "source", testHost);
  assert.equal(JSON.parse(document).format, 3);

  const result = importSettings(settings, "target", { document }, testHost);

  assert.deepEqual(result.ignored, []);

  assert.deepEqual(
    settings.values("target", testHost),
    settings.values("source", testHost),
  );

  assert.deepEqual(
    settings.values("target", testHost).task.budget.max_runtime_minutes,
    {
      enabled: false,
      amount: 43,
    },
  );

  settings.update(
    "source",
    limits({ enabled: false, amount: 17 }, {}),
    testHost,
  );

  importSettings(
    settings,
    "target",
    exportSettings(settings, "source", testHost),
    testHost,
  );

  assert.deepEqual(
    settings.values("target", testHost).task.budget.max_cost_usd,
    {
      enabled: false,
      amount: 17,
    },
  );
});

test("an import skips unsupported values and preserves omitted settings", () => {
  const settings = transferSettings();

  settings.update(
    "owner",
    {
      set: {
        task: { worktree_branch_prefix: "kept/" },
        models: { providers: { claude: { model: "saved-model" } } },
      },
    },
    testHost,
  );

  const result = importSettings(
    settings,
    "owner",
    {
      document: exported({
        task: {
          worker_profile: "researcher",
          provider: "elsewhere",
          worktree_branch_prefix: "invalid prefix!",
          later: 1,
        },
        later_setting: true,
        toString: true,
        constructor: false,
      }),
    },
    testHost,
  );

  assert.deepEqual(result.ignored, [
    "task.provider",
    "task.worktree_branch_prefix",
    "task.later",
    "later_setting",
    "toString",
    "constructor",
  ]);

  const values = settings.values("owner", testHost);
  assert.equal(values.task.worker_profile, "researcher");
  assert.equal(values.task.provider, "claude");
  assert.equal(values.task.worktree_branch_prefix, "kept/");
  assert.equal(values.models.providers.claude?.model, "saved-model");
});

test("an import rejects text that isn't a usable export", () => {
  const settings = transferSettings();

  const attempt = (document: string) => () =>
    importSettings(settings, "owner", { document }, testHost);

  assert.throws(attempt("{"), /aren't valid JSON/);
  assert.throws(attempt('{"settings": 1}'), /isn't a settings export/);
  assert.throws(attempt(exported({}, 4)), /Update the extension/);
  assert.throws(attempt(exported({ later: 1 })), /No valid settings/);
});

test("an import refuses a format 1 export from before settings were grouped", () => {
  const settings = transferSettings();

  assert.throws(
    () =>
      importSettings(
        settings,
        "owner",
        {
          document: exported({ default_worker_profile: "researcher" }, 1),
        },
        testHost,
      ),
    /These settings come from an older version\. Export them again\./,
  );

  assert.equal(
    settings.values("owner", testHost).task.worker_profile,
    "implementer",
  );
});

test("a fresh source restores default budget amounts over the target's saved amounts", () => {
  const settings = transferSettings();

  settings.update(
    "target",
    limits({ enabled: true, amount: 99 }, { enabled: true, amount: 99 }),
    testHost,
  );

  importSettings(
    settings,
    "target",
    exportSettings(settings, "source", testHost),
    testHost,
  );

  const { budget } = settings.values("target", testHost).task;
  assert.deepEqual(budget.max_cost_usd, { enabled: false, amount: 5 });
  assert.deepEqual(budget.max_runtime_minutes, { enabled: false, amount: 20 });
});
