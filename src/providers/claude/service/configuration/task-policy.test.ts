import assert from "node:assert/strict";
import { access, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { test, vi } from "vitest";

import { blockDirectory } from "../../../../../tests/support/block-directory.ts";
import { testDirectory } from "../../../../../tests/support/helpers.ts";
import type { Task } from "../../../../core/shared/tasks/model.ts";
import { claudeTaskPolicy } from "./task-policy.ts";

vi.mock("node:fs/promises", { spy: true });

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
  if (process.platform === "win32") {
    // Windows can check existence even when directory listing is denied.
    vi.mocked(access).mockRejectedValueOnce(
      Object.assign(new Error("denied"), { code: "EACCES" }),
    );
  } else {
    await blockDirectory(dir);
  }

  await assert.rejects(validate(), { code: "EACCES" });
});
