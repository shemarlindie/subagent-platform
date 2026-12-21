import assert from "node:assert/strict";

import { test } from "vitest";

import { setup } from "../../app/state/controller-test-harness.ts";
import { delegationTarget } from "./delegation.ts";

test("New task does not reuse a revoked scoped repository", (t) => {
  const { controller } = setup();
  t.onTestFinished(() => controller.dispose());

  const dialog = delegationTarget(
    { ...controller.getSnapshot(), repository: "/removed" },
    [{ repository: "/remaining", kind: "repository" }],
    false,
  );

  assert.equal(dialog.repository, "/remaining");
  assert.equal(dialog.revision, "HEAD");
});
