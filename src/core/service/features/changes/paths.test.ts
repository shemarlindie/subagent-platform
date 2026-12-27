import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { testDirectoryLinks } from "../../../../../tests/support/links.ts";
import { changePath, workspaceFilePath } from "./paths.ts";

test("workspace file paths resolve to existing files and say why others can't open", async (t) => {
  const root = await realpath(await testDirectory(t, "workspace-path-"));
  const workspace = join(root, "workspace");
  await mkdir(join(workspace, "src"), { recursive: true });
  await writeFile(join(workspace, "src", "a.ts"), "");

  assert.equal(
    await workspaceFilePath(workspace, "src/a.ts"),
    join(workspace, "src", "a.ts"),
  );

  for (const [path, reason] of [
    ["../outside.ts", /outside the task workspace/],
    ["src/missing.ts", /src\/missing\.ts doesn't exist/],
    ["src", /src isn't a file/],
  ] as const) {
    await assert.rejects(workspaceFilePath(workspace, path), reason);
  }

  if (process.platform === "win32") {
    for (const path of [
      "\\\\host.invalid\\share\\a.ts",
      "//host.invalid/share/a.ts",
      "/\\host.invalid/share/a.ts",
      "\\\\?\\UNC\\host.invalid\\share\\a.ts",
    ]) {
      await assert.rejects(
        workspaceFilePath(workspace, path),
        /outside the task workspace/,
      );
    }

    assert.equal(
      await workspaceFilePath(
        workspace,
        "\\\\?\\" + join(workspace, "src/a.ts"),
      ),
      join(workspace, "src", "a.ts"),
    );
  }

  await assert.rejects(
    workspaceFilePath(join(root, "removed"), "a.ts"),
    /workspace was removed/,
  );
});

testDirectoryLinks(
  "recorded paths keep the same name through aliases and deletion and exclude symlink escapes",
  async (linkDirectory, context) => {
    const root = await testDirectory(context, "linked-workspace-");
    const workspace = join(root, "workspace");
    const alias = join(root, "alias");
    const real = join(workspace, "real");
    const outside = join(root, "outside");
    const git = join(workspace, ".git");
    await mkdir(real, { recursive: true });
    await mkdir(outside);
    await mkdir(git);
    await linkDirectory(workspace, alias);
    await linkDirectory(real, join(workspace, "linked"));
    await linkDirectory(outside, join(workspace, "escape"));
    await linkDirectory(git, join(workspace, "metadata"));
    const path = join(real, "file.txt");
    await writeFile(path, "after");
    assert.equal(changePath(alias, await realpath(path)), "real/file.txt");
    assert.equal(changePath(workspace, "linked/file.txt"), "real/file.txt");
    await rm(path);
    assert.equal(changePath(workspace, "linked/file.txt"), "real/file.txt");

    for (const path of [
      ".",
      "../outside/file.txt",
      join(outside, "file.txt"),
      ".git/config",
      "escape/file.txt",
      "metadata/config",
    ]) {
      assert.equal(changePath(workspace, path), undefined);
    }

    if (existsSync(join(workspace, ".GIT"))) {
      assert.equal(changePath(workspace, ".GIT/config"), undefined);
    }
  },
);
