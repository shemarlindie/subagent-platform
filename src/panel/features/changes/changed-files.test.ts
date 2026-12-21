import assert from "node:assert/strict";

import { test } from "vitest";

import { listedChange } from "./changes-test-harness.ts";
import type { ListedChange } from "./types.ts";
import { nextUnviewed } from "./viewed-files.ts";

test("the next unread file follows the current one, wrapping to the start", () => {
  const files = [
    listedChange("a.ts"),
    listedChange("logo.png"),
    listedChange("b.ts"),
  ];

  const [a, logo, b] = files;
  assert.ok(a && logo && b);

  const viewed = (...files: ListedChange[]) =>
    new Map(files.map((file) => [file.path, file.signature]));

  assert.equal(nextUnviewed(viewed(), files, a), logo);
  assert.equal(nextUnviewed(viewed(logo), files, a), b);
  assert.equal(nextUnviewed(viewed(a), files, b), logo);
  // None left but the current file.
  assert.equal(nextUnviewed(viewed(logo, b), files, a), undefined);
});
