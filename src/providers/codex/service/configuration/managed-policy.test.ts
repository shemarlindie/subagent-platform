import { expect, it } from "vitest";

import { settingsSections } from "../../../../core/shared/settings/settings-document.ts";
import { scopedFeatures } from "./managed-features.ts";
import {
  policySummary,
  requirements,
  resolvePreset,
  workspaceRoots,
} from "./managed-policy.ts";

it.runIf(process.platform === "win32")(
  "leaves explicit Windows sandbox settings and requirements to Codex",
  () => {
    const catalog = ["code_mode_host", "prefer_mxc"].map((name) => ({
      name,
      stage: "stable",
    }));

    expect(scopedFeatures(catalog, null, false, false, {}).prefer_mxc).toBe(
      true,
    );

    for (const config of [
      { windows: { sandbox: "elevated" } },
      { features: { prefer_mxc: false } },
    ]) {
      expect(
        scopedFeatures(catalog, null, false, false, config),
      ).not.toHaveProperty("prefer_mxc");
    }

    expect(
      scopedFeatures(catalog, { prefer_mxc: false }, false, false, {}),
    ).not.toHaveProperty("prefer_mxc");
  },
);

it("requires the native profile and one-time approvals to fit the managed limits", () => {
  expect(resolvePreset(null, "auto")).toMatchObject({
    approvalPolicy: "on-request",
    approvalsReviewer: "auto_review",
    permissions: ":workspace",
  });

  expect(resolvePreset(null, "full-access")).toMatchObject({
    approvalPolicy: "never",
    permissions: ":danger-full-access",
  });

  expect(() =>
    resolvePreset({ allowedApprovalPolicies: ["never"] }, "ask"),
  ).toThrow(/on-request approval policy/);

  expect(() =>
    resolvePreset({ allowedPermissionProfiles: { managed: true } }, "ask"),
  ).toThrow(/permission profile/);

  expect(
    resolvePreset({ allowedPermissionProfiles: { ":read-only": true } }, "ask"),
  ).toMatchObject({ permissions: ":read-only", mode: "read-only" });

  // The workspace profile writes staged visuals unless managed policy blocks it.
  const roots = (
    managed: Parameters<typeof resolvePreset>[0],
    mode: "ask" | "read-only",
  ) => workspaceRoots(resolvePreset(managed, mode), "/repo", "/staging");

  expect(roots(null, "ask")).toEqual(["/repo", "/staging"]);

  expect(
    roots({ allowedSandboxModes: ["read-only"] }, "read-only"),
  ).toBeUndefined();

  const features = [
    { name: "code_mode_host", stage: "stable" },
    { name: "tool_call_mcp_elicitation", stage: "stable" },
    { name: "multi_agent", stage: "stable" },
    { name: "multi_agent_v2", stage: "stable" },
    { name: "apps", stage: "stable" },
    { name: "memories", stage: "stable" },
    { name: "goals", stage: "removed" },
    { name: "future_tool", stage: "beta" },
  ];

  expect(scopedFeatures(features, null, false)).toEqual({
    code_mode_host: true,
    tool_call_mcp_elicitation: true,
    multi_agent: false,
    collab: false,
    multi_agent_v2: false,
    apps: false,
    connectors: false,
    memories: false,
    memory_tool: false,
  });

  // Codex keeps the user's choice of runtime and integrations.
  expect(scopedFeatures(features, { future_tool: true }, true, true)).toEqual({
    code_mode_host: true,
    tool_call_mcp_elicitation: true,
    multi_agent: true,
    collab: true,
    memories: false,
    memory_tool: false,
  });

  expect(
    scopedFeatures(
      features,
      { multi_agent: true, multi_agent_v2: false },
      false,
    ),
  ).toMatchObject({ multi_agent: true, collab: true, multi_agent_v2: false });

  expect(() => scopedFeatures(features, { memory_tool: true }, true)).toThrow(
    /memory_tool/,
  );

  expect(() =>
    scopedFeatures(features, { tool_call_mcp_elicitation: false }, true),
  ).toThrow(/one-time MCP confirmations/);

  const managed = requirements.parse({
    requirements: {
      allowedSandboxModes: ["read-only"],
      allowedWebSearchModes: ["cached"],
      additionalDeveloperInstructions: "private instruction text",
      network: { allowUnixSockets: ["/private/socket"] },
      autoReview: {
        requiredOnModels: ["model-a"],
        ignoreRules: ["provider/model-b"],
      },
      featureRequirements: { memories: true, apps: false },
      models: { newThread: { model: "fixture", modelReasoningEffort: "low" } },
    },
  }).requirements;

  const summary = policySummary(managed, features);

  expect(summary).toMatchObject({
    managed: true,
    blocked: [
      { value: "ask", reason: expect.stringContaining("workspace-write") },
      { value: "auto" },
      { value: "full-access" },
    ],
    default_model: { id: "fixture" },
    default_effort: "low",
    notes: expect.arrayContaining([
      { label: "Automatic review", detail: expect.stringContaining("model-a") },
      {
        label: "Automatic review rules",
        detail: expect.stringContaining("provider/model-b"),
      },
      { label: "Allowed web search modes", detail: "cached" },
      { label: "Instructions", detail: expect.any(String) },
      {
        label: "Saved workspace access",
        detail: expect.stringContaining("saved"),
      },
      { label: "Required features", detail: "memories" },
      { label: "Disabled features", detail: "apps" },
      {
        label: "Worker availability",
        detail: expect.stringContaining("memories isn't supported"),
      },
      {
        label: "Network",
        detail: "Codex reports managed network settings.",
      },
    ]),
  });

  expect(JSON.stringify(summary)).not.toContain("private");
});

it("explains what happens to the selected Codex permission profile", () => {
  const policy = policySummary({ allowedSandboxModes: ["read-only"] });

  function warning(permission_profile: string) {
    const sections = settingsSections({
      values: { providers: { codex: { permission_profile } } },
      providers: ["codex"],
      catalogs: [{ provider: "codex", policy }],
    });

    const row = sections
      .flatMap(({ rows }) => rows)
      .find(
        (row) =>
          row.kind === "select" &&
          row.path === "providers.codex.permission_profile",
      );

    if (row?.kind !== "select") {
      throw new Error("Missing Codex permission profile");
    }

    return row.warning;
  }

  expect(warning("ask")).toMatch(/limits this setting to read only/i);

  expect(warning("full-access")).toMatch(
    /danger-full-access.*fail before the worker runs/i,
  );

  expect(warning("read-only")).toBeUndefined();
});

it("shows the managed child-agent value independently of the saved preference", () => {
  function childRow(
    subagents: boolean,
    featureRequirements: Record<string, boolean> = {},
  ) {
    const policy = policySummary({ featureRequirements });

    const sections = settingsSections({
      values: { providers: { codex: { subagents } } },
      providers: ["codex"],
      catalogs: [{ provider: "codex", policy }],
    });

    const row = sections
      .flatMap(({ rows }) => rows)
      .find(
        (row) =>
          row.kind === "switch" && row.path === "providers.codex.subagents",
      );

    if (row?.kind !== "switch") {
      throw new Error("Missing Allow subagents switch");
    }

    return row;
  }

  expect(childRow(false, { collab: true }).lockedValue).toBeUndefined();

  expect(
    childRow(false, { multi_agent: false, multi_agent_v2: true }),
  ).toMatchObject({
    lockedValue: true,
    secondaryLabel: "Required by policy",
    help: expect.arrayContaining([expect.stringContaining("delegate work")]),
  });

  expect(childRow(true, { multi_agent_v2: false })).toMatchObject({
    lockedValue: false,
    secondaryLabel: "Disabled by policy",
  });
});
