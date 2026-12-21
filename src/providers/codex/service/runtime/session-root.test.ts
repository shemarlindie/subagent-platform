import { realpath, symlink } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";

import { expect, test } from "vitest";

import { task } from "../../../../../dev/service/fixture-provider-test-helpers.ts";
import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { readSessionRoot } from "./session-root.ts";

test("verifies a removed worktree through its linked parent directory", async (t) => {
  const home = await realpath(await testDirectory(t, "codex-root-"));
  const linked = join(home, "linked");

  await symlink(
    home,
    linked,
    process.platform === "win32" ? "junction" : "dir",
  );

  const id = "thread";
  const path = join(home, "sessions", "rollout-" + id + ".jsonl");

  const target = {
    ...task(),
    provider_options: { codex: { effective: { home } } },
    workspace_strategy: "worktree" as const,
    workspace: join(linked, "removed"),
    session_id: id,
    session_state_ref: path,
  };

  const thread = {
    id,
    path: join(linked, "sessions", "rollout-" + id + ".jsonl"),
    cwd: join(home, "removed"),
    parentThreadId: null,
  };

  const client = {
    home,
    reportedHome: linked,
    request: async () => ({ thread }),
  };

  await expect(readSessionRoot(client, target)).resolves.toMatchObject({
    thread: { ...thread, path },
  });

  client.reportedHome = home;
  thread.path = toNamespacedPath(path);
  expect((await readSessionRoot(client, target)).ref).toBe(path);

  thread.cwd = join(home, "other");

  await expect(readSessionRoot(client, target)).rejects.toThrow(
    /different session root/,
  );
});
