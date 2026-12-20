import assert from "node:assert/strict";

import { test } from "vitest";

import { decodeFileCursor, diffPage, encodeFileCursor } from "./changes.ts";

test("each diff page contains whole files, at least one when available", () => {
  const one = "diff --git a/a b/a\n+added\n";
  const two = "diff --git a/b b/b\n-x\n";
  const parts = [one, two];

  assert.deepEqual(diffPage(parts, 0, 1_000), { diff: one + two, end: 2 });
  // A file larger than the page is still sent whole, alone.
  assert.deepEqual(diffPage(parts, 0, 5), { diff: one, end: 1 });
  assert.deepEqual(diffPage(parts, 1, 5), { diff: two, end: 2 });
  assert.deepEqual(diffPage(parts, 2, 5), { diff: "", end: 2 });
});

test("file cursors carry the tree and the next offset", () => {
  const tree = "c".repeat(64);

  assert.deepEqual(decodeFileCursor(encodeFileCursor(tree, 1_000)), {
    tree,
    offset: 1_000,
  });

  assert.throws(() => decodeFileCursor("HEAD:1"), /Invalid file cursor/);
  assert.throws(() => decodeFileCursor(`${tree}:`), /Invalid file cursor/);
});
