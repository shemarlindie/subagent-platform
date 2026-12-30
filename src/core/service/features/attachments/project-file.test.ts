import assert from "node:assert/strict";
import { mkdir, open, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test, vi, type TestContext } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import {
  testDirectoryLinks,
  type LinkDirectory,
} from "../../../../../tests/support/links.ts";
import { readProjectFile } from "./project-file.ts";

vi.mock("node:fs/promises", { spy: true });

/** A temporary folder by its canonical path, as approved projects have. */
async function folder(t: TestContext) {
  return realpath(await testDirectory(t, "project-file-"));
}

test("a line range counts only the selected bytes toward the limit", async (t) => {
  const project = await folder(t);
  await writeFile(join(project, "note.txt"), "one\ntwo\nthree\n");
  const range = { start_line: 2, end_line: 2 };
  const { bytes } = await readProjectFile(project, "note.txt", 4, range);
  assert.equal(bytes.toString(), "two\n");

  await assert.rejects(
    readProjectFile(project, "note.txt", 3, range),
    /attachment limit/,
  );
});

/** Replaces a parent directory during open and optionally restores it. */
async function swapAtOpen(
  t: TestContext,
  linkDirectory: LinkDirectory,
  restore: boolean,
) {
  const fs =
    await vi.importActual<typeof import("node:fs/promises")>(
      "node:fs/promises",
    );

  const dir = await folder(t);
  const project = join(dir, "project");
  const linked = join(project, "folder");
  await mkdir(linked, { recursive: true });
  await mkdir(join(dir, "outside"));
  await writeFile(join(linked, "note.txt"), "inside\n");
  await writeFile(join(dir, "outside", "note.txt"), "outside\n");

  const replacement = join(dir, "replacement");
  await linkDirectory(join(dir, "outside"), replacement);

  vi.mocked(open).mockImplementationOnce(async (...args) => {
    await rename(linked, join(project, "aside"));
    await rename(replacement, linked);
    const file = await fs.open(...args);

    if (restore) {
      await rm(linked);
      await rename(join(project, "aside"), linked);
    }

    return file;
  });

  return project;
}

for (const check of ["path", "identity"]) {
  testDirectoryLinks(
    "a folder swapped at open fails the " + check + " check",
    async (linkDirectory, t) => {
      // Restoring the directory hides the swap from the path check.
      const project = await swapAtOpen(t, linkDirectory, check === "identity");

      await assert.rejects(
        readProjectFile(project, "folder/note.txt", 1024),
        /folder\/note\.txt changed while it was read/,
      );
    },
  );
}
