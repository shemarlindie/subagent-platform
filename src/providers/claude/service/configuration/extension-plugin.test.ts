import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test, vi } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { extensionPluginOff } from "./extension-plugin.ts";
import { savedSettings } from "./saved-settings.ts";

test("the extension's plugin is off for every marketplace the settings enable it from", async (t) => {
  const root = await testDirectory(t, "extension-plugin-");
  const config = join(root, "config");
  const workspace = join(root, "workspace");
  await mkdir(config);
  await mkdir(join(workspace, ".claude"), { recursive: true });

  const settings = (enabledPlugins: Record<string, boolean>) =>
    JSON.stringify({ enabledPlugins });

  await writeFile(
    join(config, "settings.json"),
    settings({
      "subagent-platform@shemarlindie": true,
      "other@shemarlindie": true,
    }),
  );

  await writeFile(join(workspace, ".claude", "settings.json"), "{ not json");

  await writeFile(
    join(workspace, ".claude", "settings.local.json"),
    settings({ "subagent-platform@local-dev": true }),
  );

  vi.stubEnv("CLAUDE_CONFIG_DIR", config);

  assert.deepEqual(extensionPluginOff(await savedSettings(true, workspace)), {
    "subagent-platform@shemarlindie": false,
    "subagent-platform@local-dev": false,
  });
});
