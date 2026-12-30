import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test, vi } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import {
  firstReads,
  mockFirstRead,
} from "../../platform/filesystem/regular-file-test-harness.ts";
import { filePage } from "./attachment-page.ts";

vi.mock("node:fs/promises", { spy: true });

test("a preview retries short reads and rejects changes during the read", async (t) => {
  const path = join(await testDirectory(t, "attachment-page-"), "file");
  await writeFile(path, "preview");

  for (const [name, read, accepted] of firstReads(path)) {
    await mockFirstRead(path, read);
    const page = await filePage(path, { binary: false, valid: () => true });

    assert.deepEqual(
      page,
      accepted
        ? { state: "present", content: "preview" }
        : { state: "unavailable" },
      name,
    );
  }
});
