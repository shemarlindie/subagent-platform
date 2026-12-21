import { execFileSync } from "node:child_process";
import { realpath } from "node:fs/promises";
import { join } from "node:path";

import type { TestContext } from "vitest";

import { fixtureProvider } from "../../../dev/service/fixture-provider-test-helpers.ts";
import { Control } from "../../../src/core/service/features/tasks/runtime/control.ts";
import { Store } from "../../../src/core/service/features/tasks/storage/store.ts";
import { Workspaces } from "../../../src/core/service/features/workspaces/workspace.ts";
import { testDirectory } from "../../support/helpers.ts";
import { copyCommittedRepository } from "../../support/repository-test-harness.ts";
import { until } from "../../support/until.ts";

/** Run tasks against an approved checkout with the requested committed files. */
export async function workspaceFixture(
  t: TestContext,
  files: Record<string, string>,
) {
  const dir = await realpath(await testDirectory(t, "agent-workspace-"));
  const repo = join(dir, "repo");
  await copyCommittedRepository(repo, files);
  const provider = fixtureProvider();

  const c = new Control(
    new Store(join(dir, "tasks.sqlite")),
    new Workspaces(join(dir, "worktrees"), [repo]),
    new Map([[provider.id, provider]]),
  );

  t.onTestFinished(() => c.close());

  const done = async (id: string) => {
    await until(
      () =>
        !c.active.has(id) &&
        ["completed", "failed", "interrupted"].includes(
          c.store.get(id, "alice").status,
        ),
    );

    return c.store.get(id, "alice");
  };

  return { repo, provider, c, done };
}

/** Run Git in the checkout or a task worktree. */
export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
