import { readFile } from "node:fs/promises";

import { expect, test } from "vitest";

// Existing installs of the plugin's previous ID fail to refresh without its entry.
const previous = "subagent-extension-for-codex";

const read = async (path: string) => JSON.parse(await readFile(path, "utf8"));

const exactVersion = expect.stringMatching(/^\d+\.\d+\.\d+(-[\w.-]+)?$/);

// Users install whatever main's marketplaces list, so each entry must name its
// package at an exact version, which may be a prerelease.
test("main's marketplace installs each plugin from npm at an exact version", async () => {
  const packages = {
    [previous]: previous,
    [(await read("plugins/codex/plugin.json")).name]: (
      await read("plugins/codex/package.json")
    ).name,
  };

  const { plugins } = await read(".agents/plugins/marketplace.json");

  for (const { name, source } of plugins) {
    expect(source).toEqual({
      source: "npm",
      package: packages[name],
      version: exactVersion,
    });
  }

  const names = plugins.map(({ name }: { name: string }) => name);
  expect(names.sort()).toEqual(Object.keys(packages).sort());
});

// The list is empty until the plugin's first release adds it.
test("main's Claude Code marketplace installs the plugin from npm at an exact version", async () => {
  const { name } = await read(".agents/plugins/marketplace.json");
  const listing = await read(".claude-plugin/marketplace.json");

  // Installs from either host share the marketplace name in their plugin ID.
  expect(listing.name).toBe(name);

  for (const { name, source } of listing.plugins) {
    expect(name).toBe("subagent-platform");

    expect(source).toEqual({
      source: "npm",
      package: "@subagent-platform/claude-code-plugin",
      version: exactVersion,
    });
  }
});
