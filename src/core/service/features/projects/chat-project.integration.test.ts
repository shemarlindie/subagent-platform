import assert from "node:assert/strict";
import { copyFile, mkdir, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { test, vi, type TestContext } from "vitest";

import { blockDirectory } from "../../../../../tests/support/block-directory.ts";
import { testHost } from "../../../../../tests/support/helpers.ts";
import {
  directoryLink,
  testDirectoryLinks,
} from "../../../../../tests/support/links.ts";
import { copyCommittedRepository } from "../../../../../tests/support/repository-test-harness.ts";
import { until } from "../../../../../tests/support/until.ts";
import { Control } from "../tasks/runtime/control.ts";
import * as checkout from "../workspaces/checkout.ts";
import { git } from "../workspaces/git.ts";
import { autoRegisterChatProject, currentChatProject } from "./chat-project.ts";
import { hostProjectCandidate } from "./host-project.ts";
import { projectFixture } from "./projects-test-harness.ts";

async function fixture(t: TestContext) {
  const { dir, store, workspaces, projects, repo, reopen } =
    await projectFixture(t);

  const control = new Control(store, workspaces, new Map());
  control.projects = projects;
  t.onTestFinished(() => control.close());

  const registerChat = (repository: string, owner = "alice") =>
    autoRegisterChatProject(
      control,
      owner,
      hostDirectory(repository),
      repository,
    );

  return { dir, control, projects, repo, registerChat, reopen };
}

const hostDirectory = (directory: string) => pathToFileURL(directory).href;

test("opting out stops new approvals for that owner and preserves prior access", async (t) => {
  const f = await fixture(t);
  const prior = await f.repo("prior");
  const next = await f.repo("next");
  await f.registerChat(prior);

  f.control.settings.update(
    "alice",
    { set: { projects: { auto_register_chat: false } } },
    testHost,
  );

  await f.registerChat(next);

  assert.equal(await f.projects.resolve(prior), prior);
  await assert.rejects(f.projects.resolve(next), /outside allowed roots/);

  assert.deepEqual(
    f.projects.list().map((project) => project.repository),
    [prior],
  );

  const directory = hostDirectory(next);
  const current = await currentChatProject(f.control, "alice", directory);
  assert.match(current.next_step ?? "", /open_subagent_platform/);
  assert.match(current.next_step ?? "", /Allow tasks here/);

  assert.ok(
    current.next_step?.includes(JSON.stringify({ review_project: next })),
  );

  await f.registerChat(next, "bob");

  assert.deepEqual(await currentChatProject(f.control, "alice", directory), {
    repository: next,
    git: "no_commits",
    registered: true,
    auto_register_on_task_start: false,
  });
});

test("registration failures never block the task start", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("project");

  f.projects.register = async () => {
    throw new Error("database is locked");
  };

  await assert.doesNotReject(f.registerChat(repository));
});

testDirectoryLinks(
  "a root alias and a chat in its subfolder register the canonical checkout once",
  async (linkDirectory, t) => {
    const f = await fixture(t);
    const repository = await f.repo("project");
    await mkdir(join(repository, "src"));
    const alias = join(f.dir, "alias");
    await linkDirectory(repository, alias);

    await autoRegisterChatProject(
      f.control,
      "alice",
      hostDirectory(join(alias, "src")),
      alias,
    );

    assert.equal(await f.projects.resolve(repository), repository);

    await f.registerChat(repository);

    assert.deepEqual(
      f.projects.list().map(({ repository, kind }) => ({ repository, kind })),
      [{ repository, kind: "repository" }],
    );
  },
);

testDirectoryLinks(
  "a redirect during automatic registration cannot approve a different checkout",
  async (linkDirectory, t) => {
    const f = await fixture(t);
    const root = await f.repo("root");
    const other = await f.repo("other");
    const alias = join(f.dir, "alias");
    await linkDirectory(other, alias);
    const register = f.projects.register.bind(f.projects);

    vi.spyOn(f.projects, "register").mockImplementationOnce(async (...args) => {
      await rename(root, join(f.dir, "moved"));
      await rename(alias, root);

      return register(...args);
    });

    await f.registerChat(root);
    assert.deepEqual(f.projects.list(), []);
  },
);

test("invalid or absent host directories never grant access despite opt-in", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("project");

  for (const directory of [
    undefined,
    "relative/path",
    repository,
    "https://example.com/project",
    "file://remote-host/project",
    "file:///nonexistent-chat-project",
    "x".repeat(4097),
  ]) {
    await autoRegisterChatProject(f.control, "alice", directory, repository);
  }

  assert.deepEqual(f.projects.list(), []);

  await assert.rejects(f.projects.resolve(repository), /outside allowed roots/);
});

async function mainCheckout(t: TestContext) {
  const f = await fixture(t);
  const main = join(f.dir, "main");
  const linked = join(f.dir, "linked");
  await copyCommittedRepository(main);

  const add = (path: string) =>
    git(main, ["worktree", "add", "-q", "--detach", path]);

  return { ...f, main, linked, add };
}

test("linked chat worktrees inherit only a live main approval", async (t) => {
  const { projects, registerChat, main, linked, add, dir } =
    await mainCheckout(t);

  await projects.register(main, "parent");
  await add(linked);
  await assert.rejects(projects.resolve(linked), /outside allowed roots/);

  await projects.register(main);
  const managed = join(dir, "worktrees", "task");
  await add(managed);

  await registerChat(linked);

  assert.deepEqual(
    projects.list().map((row) => row.repository),
    [main],
  );

  const known = await projects.listWithGit();

  assert.deepEqual(
    known.filter((row) => row.inherited).map((row) => row.repository),
    [linked],
  );

  await assert.rejects(projects.resolve(managed), /outside allowed roots/);

  const access = await projects.access(linked);
  projects.remove(main);
  assert.throws(access.check, /outside allowed roots/);
  assert.deepEqual(projects.currentWithGit(), []);
  await assert.rejects(projects.resolve(linked), /outside allowed roots/);

  await projects.register(main);
  await projects.register(linked);
  assert.equal((await projects.listWithGit()).length, 2);
  projects.remove(main);
  assert.equal(await projects.resolve(linked), linked);
  await assert.rejects(projects.resolve(main), /outside allowed roots/);
});

test("the worktree list reflects checkout and approval changes during refresh", async (t) => {
  const { reopen, projects, main, linked, add, dir } = await mainCheckout(t);
  await projects.register(main);
  await add(linked);
  const redirected = join(dir, "redirected");
  await add(redirected);
  assert.equal((await projects.listWithGit()).length, 3);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
  const { listedWorktrees } = checkout;
  const list = vi.spyOn(checkout, "listedWorktrees");

  async function duringListing(change: () => Promise<unknown>) {
    const rows = await listedWorktrees(main);
    const pending = Promise.withResolvers<typeof rows>();
    list.mockClear().mockReturnValueOnce(pending.promise);
    clock.mockReturnValue(Date.now() + 10_000);
    const reading = projects.prepareGit("list");
    await until(() => list.mock.calls.length > 0);
    await change();
    pending.resolve(rows);
    await reading;

    return projects.currentWithGit().map((row) => row.repository);
  }

  const other = join(dir, "other");

  assert.deepEqual(
    new Set(await duringListing(() => add(other))),
    new Set([main, linked, other, redirected]),
  );

  const added = join(dir, "added");

  const retained = await duringListing(async () => {
    await git(main, ["worktree", "remove", linked]);
    await assert.rejects(projects.resolve(linked));
    const moved = join(dir, "moved");
    await rename(redirected, moved);
    await symlink(moved, redirected, directoryLink);
    await assert.rejects(projects.resolve(redirected));

    list.mockImplementationOnce(async () => {
      await add(added);
      throw new Error("Git unavailable");
    });
  });

  assert.deepEqual(retained, [main, other]);

  assert.ok(
    (await projects.listWithGit()).some((row) => row.repository === added),
  );

  const replaced = await duringListing(async () => {
    const cli = reopen();
    cli.remove(main);
    await cli.register(main);
  });

  assert.deepEqual(replaced, [main]);
});

test("replaced or moved worktrees cannot inherit through stale Git entries", async (t) => {
  const { projects, main, linked, add, dir, repo } = await mainCheckout(t);
  await add(linked);
  await projects.register(main);
  assert.equal(await projects.resolve(linked), linked);
  const sibling = join(dir, "sibling");
  await add(sibling);
  await copyFile(join(sibling, ".git"), join(linked, ".git"));
  await assert.rejects(projects.resolve(linked), /outside allowed roots/);
  const moved = join(dir, "moved");
  await rename(sibling, moved);
  await repo("sibling");
  await assert.rejects(projects.resolve(sibling), /outside allowed roots/);
  await assert.rejects(projects.resolve(moved), /outside allowed roots/);
});

test("automatic registration preserves existing parent grants", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("parent-project");
  await f.projects.register(repository, "parent");
  const nested = await f.repo("parent-project/nested");

  await f.registerChat(repository);
  await f.registerChat(nested);

  assert.equal(await f.projects.resolve(nested), nested);

  assert.deepEqual(
    f.projects.list().map(({ repository, kind }) => ({ repository, kind })),
    [{ repository, kind: "parent" }],
  );
});

async function plainFolder(dir: string, name: string) {
  const folder = join(dir, name);
  await mkdir(folder, { recursive: true });

  return folder;
}

test("an unregistered plain chat folder is reported, offered and never added", async (t) => {
  const f = await fixture(t);
  const folder = await plainFolder(f.dir, "notes");

  const current = await currentChatProject(
    f.control,
    "alice",
    hostDirectory(folder),
  );

  assert.equal(current.repository, folder);
  assert.equal(current.git, "none");
  assert.equal(current.registered, false);
  assert.equal(current.auto_register_on_task_start, false);
  assert.match(current.next_step ?? "", /Allow tasks here/);

  await f.registerChat(folder);

  assert.deepEqual(f.projects.list(), []);
});

test("a chat in a registered plain folder's subfolder resolves to that folder", async (t) => {
  const f = await fixture(t);
  const folder = await plainFolder(f.dir, "notes");
  const child = await plainFolder(folder, "deep/inside");
  await f.projects.register(folder);

  const current = await currentChatProject(
    f.control,
    "alice",
    hostDirectory(child),
  );

  assert.equal(current.repository, folder);
  assert.equal(current.registered, true);
});

test("a directory registration would reject is no candidate", async (t) => {
  const f = await fixture(t);

  assert.equal(
    await hostProjectCandidate(f.control, pathToFileURL("/").href),
    undefined,
  );
});

test.skipIf(process.getuid?.() === 0)(
  "a folder the service can't read stays a candidate with unknown Git",
  async (t) => {
    const f = await fixture(t);
    const folder = await plainFolder(f.dir, "blocked");
    await blockDirectory(folder);

    assert.deepEqual(
      await hostProjectCandidate(f.control, pathToFileURL(folder).href),
      { repository: folder },
    );

    await f.registerChat(folder);
    assert.deepEqual(f.projects.list(), []);
  },
);

test.runIf(process.platform === "linux")(
  "a session in a worktree made by Git for Windows names the cause",
  async (t) => {
    const f = await fixture(t);
    const worktree = join(f.dir, "worktree");
    const folder = join(worktree, "src");
    await mkdir(folder, { recursive: true });

    await writeFile(
      join(worktree, ".git"),
      "gitdir: C:/repo/.git/worktrees/worktree\n",
    );

    await assert.rejects(
      currentChatProject(f.control, "alice", hostDirectory(folder)),
      /Git for Windows created/,
    );
  },
);
