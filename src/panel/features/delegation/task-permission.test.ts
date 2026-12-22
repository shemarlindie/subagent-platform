import { expect, test } from "vitest";

import { withSetting } from "../../../core/shared/settings/settings-schema.ts";
import { codexMetadataWithoutSandbox } from "../../../providers/codex/shared/metadata.ts";
import { defaults } from "../../app/state/controller-test-harness.ts";
import { sandboxWarning } from "./task-permission.ts";

test("a missing sandbox warns only for modes that need one", () => {
  const worker = (
    profile: string,
    metadata = codexMetadataWithoutSandbox(),
  ) => ({
    provider: "codex",
    profile,
    info: {
      provider: "codex",
      profiles: [profile],
      capabilities: {},
      metadata,
    },
  });

  const saved = (mode: string) =>
    withSetting(defaults, "providers.codex.permission_profile", mode);

  const warned = (profile: string, mode: string, settings?: unknown) =>
    !!sandboxWarning(worker(profile), mode, settings);

  expect(warned("implementer", "ask")).toBe(true);
  expect(warned("implementer", "full-access")).toBe(false);
  expect(warned("implementer", "inherit", saved("ask"))).toBe(true);
  expect(warned("implementer", "inherit", saved("full-access"))).toBe(false);
  // The saved mode isn't known yet.
  expect(warned("implementer", "inherit")).toBe(false);
  // The role runs Read only whatever the form holds.
  expect(warned("researcher", "full-access")).toBe(true);
});
