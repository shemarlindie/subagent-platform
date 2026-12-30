import { execFileSync } from "node:child_process";
import { mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";

import { vi, type TestContext } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { Store } from "../tasks/storage/store.ts";
import { Workspaces } from "../workspaces/workspace.ts";
import { Projects } from "./projects.ts";

/** An empty project registry with real Git roots that start without commits. */
export async function projectFixture(t: TestContext) {
  const dir = await realpath(await testDirectory(t, "projects-test-"));
  const db = join(dir, "registry.sqlite");

  function openRegistry() {
    const store = new Store(db);
    const workspaces = new Workspaces(join(dir, "worktrees"), []);
    const changed = vi.fn<(accessChanged: boolean) => void>();
    const projects = new Projects(store.database, workspaces, changed);

    t.onTestFinished(() => {
      if (store.database.client.isOpen) store.close();
    });

    return { store, workspaces, projects, changed };
  }

  const reopen = () => openRegistry().projects;

  async function repo(name: string) {
    const path = join(dir, name);
    await mkdir(path, { recursive: true });
    execFileSync("git", ["init", "-q", path]);

    return path;
  }

  return { dir, ...openRegistry(), repo, reopen };
}

/** Change the reviewed folder after the access lookup but before the registry writes. */
export function beforeRegistration(
  projects: Projects,
  change: () => Promise<void>,
) {
  const register = projects.register.bind(projects);

  vi.spyOn(projects, "register").mockImplementationOnce(async (...args) => {
    await change();

    return register(...args);
  });
}
