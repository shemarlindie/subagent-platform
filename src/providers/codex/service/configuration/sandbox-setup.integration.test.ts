import { writeFile } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";

import { expect, it, vi } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { installCodex } from "../../../cli-test-harness.ts";
import { CodexDiscovery } from "./discovery.ts";
import { CodexSandboxSetup } from "./sandbox-setup.ts";

it("reports why Codex's setup failed and rechecks the sandbox after each run", async (t) => {
  const root = await testDirectory(t, "codex-sandbox-setup-");
  await installCodex(root);
  await writeFile(join(root, "discovery-mode"), "mxc unavailable");

  const discovery = new CodexDiscovery(root, {
    PATH: [root, dirname(process.execPath)].join(delimiter),
    HOME: root,
    CODEX_HOME: join(root, "home"),
  });

  const launch = vi.fn(() => discovery.localLaunch());
  const refresh = vi.fn(async () => {});
  const setup = new CodexSandboxSetup(root, launch, refresh);

  expect(() => setup.start("other")).toThrow();

  setup.start("elevated");
  // Another press follows the setup that is running.
  setup.start("unelevated");
  expect(await setup.wait(0)).toEqual({ running: true });

  expect(await setup.wait(15_000)).toEqual({
    running: false,
    error: "The administrator prompt was declined.",
  });

  expect(launch).toHaveBeenCalledTimes(1);

  setup.start("unelevated");
  expect(await setup.wait(15_000)).toEqual({ running: false });
  expect(refresh).toHaveBeenCalledTimes(2);
});
