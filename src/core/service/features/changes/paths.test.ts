import assert from "node:assert/strict";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { workspaceFilePath } from "./paths.ts";

// changePath's own rules, such as symlink escapes, are covered with the change store.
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
