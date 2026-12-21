import assert from "node:assert/strict";
import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import type { Task } from "../../../../core/shared/tasks/model.ts";
import { claudeTaskPolicy } from "./task-policy.ts";

test("Claude continuation reports only a missing transcript as a missing session", async (t) => {
  const dir = await testDirectory(t, "claude-policy-");
  const path = join(dir, "session.jsonl");

  const validate = () =>
    claudeTaskPolicy.validateSession({ session_state_ref: path } as Task);

  await assert.rejects(validate(), { code: "session_missing" });
  await writeFile(path, "session");
  await assert.doesNotReject(validate());
  await assert.doesNotReject(claudeTaskPolicy.validateSession({} as Task));

  // An unreadable transcript may come back, so the session is kept.
  await chmod(dir, 0o000);
  t.onTestFinished(() => chmod(dir, 0o700));
  await assert.rejects(validate(), { code: "EACCES" });
});
