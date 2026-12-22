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

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();

  return { ...fs, open: vi.fn(fs.open) };
});

/** A temporary folder by its canonical path, as approved projects have. */
async function folder(t: TestContext) {
  return realpath(await testDirectory(t, "project-file-"));
}

test("a project file reads whole or by line range, within its byte limit", async (t) => {
  const project = await folder(t);
  await mkdir(join(project, "folder"));
  await writeFile(join(project, "folder", "note.txt"), "one\ntwo\nthree\n");

  assert.equal(
    (await readProjectFile(project, "folder/note.txt", 1024)).bytes.toString(),
    "one\ntwo\nthree\n",
  );

  assert.equal(
    (
      await readProjectFile(project, "folder/note.txt", 1024, {
        start_line: 2,
        end_line: 2,
      })
    ).bytes.toString(),
    "two\n",
  );

  await assert.rejects(
    readProjectFile(project, "folder/note.txt", 4),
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
