import assert from "node:assert/strict";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { findPackageRoot } from "./runtime.ts";

async function manifest(directory: string, name: string) {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "package.json"), JSON.stringify({ name }));
}

const moduleAt = (...segments: string[]) =>
  pathToFileURL(join(...segments, "module.js"));

test.for(["subagent-platform", "@subagent-platform/claude-code-plugin"])(
  "finds %s above unrelated and malformed manifests",
  async (name, t) => {
    const root = await realpath(await testDirectory(t, "package-root-"));
    await manifest(root, name);
    await manifest(join(root, "dist", "vendor"), "some-dependency");
    await writeFile(join(root, "dist", "package.json"), "{ not json");

    assert.equal(
      findPackageRoot(moduleAt(root, "dist", "vendor", "lib")),
      root,
    );
  },
);

test("package lookup fails outside an installation", async (t) => {
  const root = await realpath(await testDirectory(t, "package-root-"));

  assert.throws(
    () => findPackageRoot(moduleAt(root, "dist")),
    /No subagent-platform package\.json found above .*the installation is incomplete/,
  );
});
