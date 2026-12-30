import { expect, test } from "vitest";

import {
  settingRowSchema,
  settingSectionSchema,
} from "./document-contract.generated.ts";
import type { ModelScope } from "./document-contract.ts";
import { settingsSections } from "./settings-document.ts";
import { settingsDefaults } from "./settings-schema.ts";

const option = { value: "default", label: "Inherit" };

const scope: ModelScope = {
  id: "claude",
  label: "Claude",
  model: { path: "models.providers.claude.model", label: "Claude model" },
  effort: {
    path: "models.providers.claude.reasoning_effort",
    label: "Claude reasoning",
    options: [option],
    unsupported: false,
  },
};

test("rejects malformed setting rows", () => {
  for (const row of [
    { kind: "select", path: "task.provider", label: "Provider" },
    { kind: "models" },
    {
      kind: "models",
      scopes: [{ ...scope, effort: { ...scope.effort, options: undefined } }],
    },
    {
      kind: "text",
      path: "task.worktree_branch_prefix",
      label: "Prefix",
      maxLength: "100",
      pattern: "",
    },
    {
      kind: "budget",
      path: "task.budget.max_cost_usd",
      label: "Cost",
      unit: "USD",
      min: false,
    },
    { kind: "switch", path: 1, label: "Enabled" },
    { kind: "unknown", path: "unknown", label: "Unknown" },
  ]) {
    expect(settingRowSchema.safeParse(row).success, JSON.stringify(row)).toBe(
      false,
    );
  }
});

test("validates sections produced for the settings dialog", () => {
  const values = settingsDefaults("claude");

  const sections = settingsSections({
    values,
    providers: ["claude"],
    catalogs: [],
  });

  expect(sections.length).toBeGreaterThan(0);

  for (const section of sections) {
    expect(settingSectionSchema.parse(section)).toEqual(section);
  }
});

test("speed stays selectable while the catalog is unavailable", () => {
  const path = "models.providers.codex.speed";

  for (const speed of ["default", "fast"]) {
    const sections = settingsSections({
      providers: ["codex"],
      catalogs: [],
      values: { models: { providers: { codex: { speed } } } },
    });

    const rows = sections.flatMap((section) => section.rows);
    const menu = rows.find((row) => row.kind === "select" && row.path === path);

    expect(menu?.kind === "select" && menu.options).toContainEqual(
      expect.objectContaining({ value: speed }),
    );
  }
});

test("only a managed provider's section shows its managed policy", () => {
  const managed = { managed: true, blocked: [], notes: [] };
  const unmanaged = { ...managed, managed: false };

  for (const [claude, codex, expected] of [
    [undefined, unmanaged, []],
    [managed, undefined, ["claude"]],
    [unmanaged, managed, ["codex"]],
    [managed, managed, ["claude", "codex"]],
  ] as const) {
    const sections = settingsSections({
      values: {},
      providers: ["claude", "codex"],
      catalogs: [
        { provider: "claude", policy: claude },
        { provider: "codex", policy: codex },
      ],
    });

    const withPolicy = sections
      .filter(
        (section) => settingSectionSchema.parse(section).policyGroups?.length,
      )
      .map(({ id }) => id);

    expect(withPolicy).toEqual(expected);
  }
});

test("a worker problem joins the setting's policy warning and offers its setup", () => {
  const path = "providers.codex.permission_profile";

  const sandboxSetup = {
    provider: "codex",
    options: [{ value: "elevated", label: "Set up sandbox" }],
  };

  const sections = settingsSections({
    values: { providers: { codex: { permission_profile: "ask" } } },
    providers: ["codex"],
    catalogs: [
      {
        provider: "codex",
        policy: {
          managed: true,
          blocked: [{ value: "ask", reason: "Blocked by policy." }],
          notes: [],
        },
      },
    ],
    warnings: { [path]: "No sandbox." },
    sandboxSetups: { [path]: sandboxSetup },
  });

  const row = sections
    .flatMap((section) => section.rows)
    .find((r) => r.kind === "select" && r.path === path);

  expect(row).toMatchObject({
    warning: expect.stringMatching(/Blocked by policy\..+ No sandbox\.$/),
    sandboxSetup,
  });
});

test("an unavailable sandbox can only be turned off", () => {
  const path = "providers.claude.sandbox";
  const reason = "Unavailable on this worker.";

  for (const on of [false, true]) {
    const sections = settingsSections({
      values: { providers: { claude: { sandbox: on } } },
      providers: ["claude"],
      catalogs: [],
      unavailableSwitches: { [path]: reason },
    });

    const row = sections
      .find((s) => s.id === "claude")
      ?.rows.find((r) => r.kind === "switch" && r.path === path);

    expect(row).toMatchObject(
      on
        ? { warning: expect.stringContaining(reason) }
        : { lockedValue: false, help: [reason] },
    );

    if (on) expect(row).not.toHaveProperty("lockedValue");
  }
});
