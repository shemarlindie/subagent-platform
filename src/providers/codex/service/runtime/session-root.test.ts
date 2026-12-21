import { realpath } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";

import { expect } from "vitest";

import { task } from "../../../../../dev/service/fixture-provider-test-helpers.ts";
import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { testDirectoryLinks } from "../../../../../tests/support/links.ts";
import { readSessionRoot } from "./session-root.ts";

testDirectoryLinks(
  "verifies a removed worktree through its linked parent directory",
  async (linkDirectory, t) => {
    const home = await realpath(await testDirectory(t, "codex-root-"));
    const linked = join(home, "linked");

    await linkDirectory(home, linked);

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
  },
);
