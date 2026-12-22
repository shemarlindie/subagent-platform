import { writeFile } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";

import { expect, it } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { installCodex } from "../../../cli-test-harness.ts";
import { CodexDiscovery } from "./discovery.ts";
import { CodexSandboxCheck } from "./sandbox-check.ts";

it.runIf(process.platform === "win32")(
  "warns only when neither a configured sandbox nor MXC is available",
  async (t) => {
    const root = await testDirectory(t, "codex-sandbox-");
    await installCodex(root);

    const env = {
      PATH: [root, dirname(process.execPath)].join(delimiter),
      HOME: root,
      CODEX_HOME: join(root, "home"),
    };

    const check = new CodexSandboxCheck(root, new CodexDiscovery(root, env));

    for (const [mode, warned] of [
      ["ready", false],
      ["mxc available", false],
      ["mxc unavailable", true],
    ] as const) {
      await writeFile(join(root, "discovery-mode"), mode);
      const { nativePermissions } = await check.metadata(true);
      expect(!!nativePermissions?.warning, mode).toBe(warned);
    }
  },
);
