import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi, type TestContext } from "vitest";

import { fixtureProvider } from "../../../../../dev/service/fixture-provider-test-helpers.ts";
import { blockDirectory } from "../../../../../tests/support/block-directory.ts";
import { testHost } from "../../../../../tests/support/helpers.ts";
import { testDirectoryLinks } from "../../../../../tests/support/links.ts";
import { until } from "../../../../../tests/support/until.ts";
import {
  taskDeletionPreviewSchema,
  taskDeletionReportSchema,
} from "../../../shared/tasks/deletion-contract.generated.ts";
import { callTool } from "../../platform/server/tools.ts";
import { Control } from "../tasks/runtime/control.ts";
import * as checkout from "../workspaces/checkout.ts";
import * as gitProbes from "../workspaces/git.ts";
import { git } from "../workspaces/git.ts";
import { projectFixture as fixture } from "./projects-test-harness.ts";

// Worker threads don't pass a stubbed HOME to the native homedir().
vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:os")>();

  return {
    ...actual,
    homedir: () => process.env.HOME ?? actual.homedir(),
  };
});

async function projectControl(t: TestContext) {
  const f = await fixture(t);
  const provider = fixtureProvider();

  const control = new Control(
    f.store,
    f.workspaces,
    new Map([[provider.id, provider]]),
  );

  control.projects = f.projects;
  t.onTestFinished(() => control.close());

  const start = (repository: string, description: string) =>
    control.start(
      "owner",
      { provider: provider.id, repository, description },
      testHost,
    );

  const ui = (name: string, args: unknown) =>
    callTool(control, "owner", name, args, testHost, "user");

  return { ...f, control, provider, start, ui };
}

async function removalFixture(t: TestContext) {
  const f = await projectControl(t);
  const repository = await f.repo("repo");
  await f.projects.register(repository);
  f.control.stopped = true;
  const task = (path = repository) => f.start(path, "Preserved task data");

  return { ...f, repository, task };
}

test("missing project cleanup skips restored folders, renewed approvals and parent grants", async (t) => {
  const f = await removalFixture(t);
  const restored = await f.repo("restored");
  const missing = await f.repo("missing");
  await f.projects.register(restored);
  await f.projects.register(missing);
  await f.projects.register(f.dir, "parent");

  for (const path of [f.repository, restored, missing]) {
    await rm(path, { recursive: true });
  }

  const listed = (await f.projects.listWithGit())
    .filter((row) => row.missing)
    .map((row) => row.repository);

  assert.deepEqual(listed, [missing, f.repository, restored]);

  await f.repo("restored");
  const { missingCheckout } = checkout;

  vi.spyOn(checkout, "missingCheckout").mockImplementation(async (path) => {
    const absent = await missingCheckout(path);

    // Renew the grant after its folder was checked.
    if (path === f.repository) {
      await f.control.removeProject("owner", path);
      await f.projects.register(await f.repo("repo"));
    }

    return absent;
  });

  const result = await f.control.removeMissingProjects("owner", [
    ...listed,
    f.dir,
  ]);

  assert.deepEqual(result.removed, [missing]);

  assert.deepEqual(
    f.projects.list().map((row) => row.repository),
    [f.dir, f.repository, restored],
  );
});

test("a missing folder batch requires the reviewed folders and keeps unverifiable Git resources", async (t) => {
  const f = await removalFixture(t);
  const second = await f.repo("parent/second");
  await f.projects.register(second);
  const paths = [f.repository, second];
  const saved = await f.task();
  const workspace = join(f.workspaces.root, "kept");
  await mkdir(workspace, { recursive: true });

  f.store.save({
    ...f.store.get(saved.id, "owner"),
    workspace_strategy: "worktree",
    workspace,
    branch: "task/kept",
  });

  const other = await f.task(second);

  for (const path of paths) await rm(path, { recursive: true });
  const parent = join(f.dir, "parent");
  await rm(parent, { recursive: true });
  await writeFile(parent, "no longer a directory");

  const preview = taskDeletionPreviewSchema.parse(
    await f.ui("app_preview_task_deletion", { missing: paths }),
  );

  assert.deepEqual(
    preview.tasks.map((task) => task.id).sort(),
    [saved.id, other.id].sort(),
  );

  assert.deepEqual(
    preview.tasks.find((task) => task.id === saved.id)?.retainedWorktree,
    { worktree: workspace, branch: "task/kept", missingCheckout: true },
  );

  const remove = () =>
    f.ui("app_remove_missing_projects", {
      repositories: paths,
      delete_tasks: true,
      confirmation: preview.confirmation,
    });

  await rm(parent);
  await f.repo("parent/second");
  await assert.rejects(remove(), /Review missing folders again/);
  assert.equal(f.store.all().length, 2);
  await rm(second, { recursive: true });

  const { deleted_task_ids } = taskDeletionReportSchema.parse(await remove());
  assert.deepEqual(deleted_task_ids.sort(), [saved.id, other.id].sort());

  assert.equal(f.projects.list().length, 0);
  assert.equal(f.store.all().length, 0);
  assert.equal(await realpath(workspace), workspace);
});

test("a pending folder trust change requires its project registration even under an approved parent", async (t) => {
  const f = await removalFixture(t);
  await f.projects.register(f.dir, "parent");

  const write = vi.fn((_decision: unknown, check: () => void) => {
    f.projects.remove(f.repository);
    check();
  });

  Object.assign(f.provider, { folderTrust: { write } });

  const change = () =>
    f.ui("app_write_folder_trust", {
      provider: f.provider.id,
      repository: f.repository,
      version: "1",
      choice: "trusted",
    });

  await assert.rejects(change(), /individually registered/);
  await assert.rejects(change(), /individually registered/);
  assert.equal(write.mock.calls.length, 1);
});

test("removing project task data deletes its tasks, history and approval", async (t) => {
  const f = await removalFixture(t);
  const first = await f.task();

  const review = async () =>
    taskDeletionPreviewSchema.parse(
      await f.ui("app_preview_task_deletion", { repository: f.repository }),
    );

  const earlier = await review();
  const second = await f.task();
  const discard = vi.spyOn(f.workspaces, "discard");

  await assert.rejects(
    f.control.removeProject("owner", f.repository, {
      delete_tasks: true,
      confirmation: earlier.confirmation,
    }),
    /Deletion details changed/,
  );

  expect(discard).not.toHaveBeenCalled();
  const ids = [first.id, second.id].sort();

  assert.deepEqual(
    f.store
      .all()
      .map((task) => task.id)
      .sort(),
    ids,
  );

  assert.equal(await f.projects.resolve(f.repository), f.repository);
  const current = await review();

  await f.ui("app_remove_project", {
    repository: f.repository,
    delete_tasks: true,
    confirmation: current.confirmation,
  });

  assert.deepEqual(discard.mock.calls.map(([task]) => task.id).sort(), ids);
  assert.deepEqual(f.store.all(), []);
  assert.deepEqual(f.projects.list(), []);
  assert.throws(() => f.store.events(first.id, "owner"), /Task not found/);
});

test("failed project cleanup keeps approval and remaining tasks and reports partial deletion", async (t) => {
  const f = await removalFixture(t);
  await f.task();
  await f.task();
  const [first, kept] = f.store.all();
  assert.ok(first && kept);

  const remove = () =>
    f.control.removeProject("owner", f.repository, { delete_tasks: true });

  const failure = new Error("Worktree cleanup failed");

  vi.spyOn(f.workspaces, "discard")
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(failure);

  await expect(remove()).rejects.not.toHaveProperty("deletedTaskIds");
  assert.equal(f.store.all().length, 2);

  await expect(remove()).rejects.toMatchObject({
    message: expect.stringMatching(
      /Saved approvals were not removed.*Some task data may already be removed.*Worktree cleanup failed/,
    ),
    deletedTaskIds: [first.id],
  });

  assert.equal(f.store.get(kept.id, "owner").id, kept.id);
  assert.equal(await f.projects.resolve(f.repository), f.repository);
  f.control.rename("owner", kept.id, "Retry cleanup");
  expect(await remove()).toMatchObject({ deleted_task_ids: [kept.id] });
  assert.deepEqual(f.store.all(), []);
  assert.deepEqual(f.projects.list(), []);
});

test("project removal locks new tasks and every batch member during cleanup", async (t) => {
  const f = await removalFixture(t);
  const first = await f.task();
  const second = await f.task();
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();

  vi.spyOn(f.workspaces, "discard")
    .mockImplementationOnce(async () => {
      started.resolve();
      await gate.promise;
    })
    .mockResolvedValue(undefined);

  const removal = f.control.removeProject("owner", f.repository, {
    delete_tasks: true,
  });

  await started.promise;

  try {
    await assert.rejects(f.task(), /being (?:removed|deleted)/);

    for (const task of [first, second]) {
      assert.throws(
        () => f.control.rename("owner", task.id, "Changed"),
        /being (?:removed|deleted)/,
      );

      await assert.rejects(
        f.control.send("owner", task.id, "Continue", "user"),
        /being (?:removed|deleted)/,
      );

      await assert.rejects(
        f.control.delete("owner", task.id),
        /being (?:removed|deleted)/,
      );
    }

    await assert.rejects(
      f.control.removeProject("owner", f.repository),
      /being (?:removed|deleted)/,
    );

    assert.equal(f.store.all().length, 2);
  } finally {
    gate.resolve();
    await removal;
  }

  assert.deepEqual(f.store.all(), []);
  assert.deepEqual(f.projects.list(), []);
});

test("the picker requires user authority and valid registrations persist across connections", async (t) => {
  const f = await projectControl(t);
  const repository = await f.repo("new-project");

  const register = (path: string) =>
    f.ui("app_register_project", { repository: path });

  await assert.rejects(
    callTool(f.control, "owner", "app_browse_project", {}, testHost),
    /user interface/i,
  );

  await assert.rejects(register("relative/path"), /absolute/i);
  const nested = join(repository, "src");
  await mkdir(nested);

  await assert.rejects(
    register(nested),
    (error: Error) =>
      error.message.includes("inside the Git repository") &&
      error.message.includes(`Add ${repository} instead`),
  );

  assert.deepEqual(f.projects.list(), []);
  await register(repository);
  const cli = f.reopen();
  assert.equal(await cli.resolve(repository), repository);

  const other = await f.repo("other");
  await assert.rejects(f.projects.resolve(other), /outside allowed roots/);
  await cli.register(other);
  assert.equal(await f.projects.resolve(other), other);

  assert.deepEqual(
    f.projects.list().map((p) => p.repository),
    [repository, other],
  );
});

testDirectoryLinks(
  "approved roots allow aliases but block siblings and escapes",
  async (linkDirectory, t) => {
    const f = await fixture(t);
    const parent = join(f.dir, "approved");

    const inside = await f.repo(
      process.platform === "win32"
        ? "approved/Projet été"
        : "approved/trailing space ",
    );

    const outside = await f.repo("approved-sibling/outside");
    await f.projects.register(parent, "parent");
    assert.equal(await f.projects.resolve(inside), inside);
    await assert.rejects(f.projects.resolve(outside), /outside allowed roots/);
    const escape = join(parent, "escape");

    await linkDirectory(outside, escape);

    await assert.rejects(f.projects.resolve(escape), /outside allowed roots/);
    const alias = join(f.dir, "alias");
    await linkDirectory(inside, alias);
    assert.equal(await f.projects.resolve(alias), inside);
    await assert.rejects(f.projects.resolve(parent), /git|repository root/i);
  },
);

testDirectoryLinks(
  "registration resolves aliases and removal only accepts the saved path",
  async (linkDirectory, t) => {
    const f = await fixture(t);
    const repository = await f.repo("repo");
    const alias = join(f.dir, "alias");
    await linkDirectory(repository, alias);
    await f.projects.register(alias);
    await f.projects.register(repository);

    assert.deepEqual(
      f.projects.list().map((project) => project.repository),
      [repository],
    );

    f.projects.remove(alias);
    assert.equal(await f.projects.resolve(repository), repository);
  },
);

test("project renames persist across registrations and only successful changes notify the panel", async (t) => {
  const { projects, repo, reopen, changed } = await fixture(t);
  const repository = await repo("repo");
  await projects.register(repository);
  projects.rename(repository, "  My project  ");
  await projects.register(repository);

  const cli = reopen();
  assert.equal(cli.list()[0]?.name, "My project");
  const longest = "x".repeat(200);
  cli.rename(repository, longest);

  for (const name of ["", " \n\t ", longest + "x"]) {
    assert.throws(() => projects.rename(repository, name));
  }

  assert.equal(projects.list()[0]?.name, longest);
  assert.equal(await projects.resolve(repository), repository);
  projects.remove(repository);
  assert.throws(() => projects.rename(repository, "Gone"), /no longer/);
  assert.deepEqual(projects.list(), []);
  assert.deepEqual(changed.mock.calls, [[true], [false], [true]]);
});

test("removing a listed child preserves its explicit parent grant", async (t) => {
  const f = await fixture(t);
  const repository = await f.repo("parent/repo");
  const parent = join(f.dir, "parent");
  await f.projects.register(parent, "parent");
  await f.projects.register(repository);
  f.projects.remove(repository);

  assert.deepEqual(f.projects.list(), [
    { repository: parent, name: "parent", kind: "parent" },
  ]);

  assert.equal(await f.projects.resolve(repository), repository);
});

function firstCommit(repository: string) {
  execFileSync("git", [
    "-C",
    repository,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--allow-empty",
    "-qm",
    "initial",
  ]);
}

test("removing approval preserves task history and files but blocks new tasks and continuation", async (t) => {
  const f = await projectControl(t);
  const { control } = f;
  const repository = await f.repo("repo");

  firstCommit(repository);

  const file = join(repository, "keep.txt");
  await writeFile(file, "User file");
  await f.projects.register(repository);

  const task = await f.start(repository, "Review [input]");

  await until(() => !!f.store.get(task.id, "owner").pending_input);
  const waiting = f.store.get(task.id, "owner");
  await control.removeProject("owner", repository);
  assert.ok(control.active.has(task.id));
  assert.deepEqual(f.store.get(task.id, "owner"), waiting);
  assert.equal(await realpath(file), file);

  await control.interrupt("owner", task.id);
  const stopped = f.store.get(task.id, "owner");

  await assert.rejects(
    f.start(repository, "Another task"),
    /outside allowed roots/,
  );

  await assert.rejects(
    control.send("owner", task.id, "Continue", "user"),
    /outside allowed roots/,
  );

  assert.equal(f.store.all().length, 1);
  assert.deepEqual(f.store.get(task.id, "owner"), stopped);
});

test("a missing folder blocks no other project and loses access only on removal", async (t) => {
  const { projects, repo, dir, workspaces } = await fixture(t);
  const absent = await repo("gone/repo");
  const available = await repo("available");
  const outside = await repo("outside");
  await projects.register(absent);
  await projects.register(available);
  const parent = join(dir, "gone");
  await rm(parent, { recursive: true });

  async function checkMissing(code: string) {
    assert.equal(await projects.resolve(available), available);

    assert.deepEqual(
      projects.list().map((p) => p.repository),
      [available, absent],
    );

    await assert.rejects(projects.resolve(absent), { code });
    await assert.rejects(projects.resolve(outside), /outside allowed roots/);
  }

  await checkMissing("ENOENT");
  await repo("gone/repo");
  assert.equal(await projects.resolve(absent), absent);
  await rm(parent, { recursive: true });
  await writeFile(parent, "no longer a directory");
  await checkMissing(process.platform === "win32" ? "ENOENT" : "ENOTDIR");

  projects.remove(absent);
  projects.remove(absent);
  assert.deepEqual(workspaces.allowedRoots, [available]);
  assert.equal(await projects.resolve(available), available);
  await rm(parent);
  await repo("gone/repo");
  await assert.rejects(projects.resolve(absent), /outside allowed roots/);
});

testDirectoryLinks(
  "unexpected approved-root filesystem errors still fail closed",
  async (linkDirectory, t) => {
    const f = await fixture(t);
    const broken = await f.repo("broken");
    const available = await f.repo("available");
    await f.projects.register(broken);
    await f.projects.register(available);
    await rm(broken, { recursive: true });
    await linkDirectory(broken, broken);
    await assert.rejects(f.projects.resolve(available), { code: "ELOOP" });
  },
);

test("repository approval does not grant access to independent nested repositories", async (t) => {
  const f = await fixture(t);
  const outer = await f.repo("outer");
  const nested = await f.repo("outer/nested");
  await f.projects.register(outer);
  assert.equal(await f.projects.resolve(outer), outer);

  await assert.rejects(
    f.projects.resolve(nested),
    /outside allowed roots|not registered/i,
  );

  await f.projects.register(nested);
  assert.equal(await f.projects.resolve(nested), nested);

  const another = await f.repo("outer/another");

  await assert.rejects(
    f.projects.resolve(another),
    /outside allowed roots|not registered/i,
  );

  await f.projects.register(outer, "parent");
  assert.equal(await f.projects.resolve(another), another);
});

test("tasks and interrupted continuations stay bound to the chosen project", async (t) => {
  const f = await projectControl(t);
  const { control } = f;

  const a = await f.repo("a");
  const b = await f.repo("b");

  for (const repo of [a, b]) {
    firstCommit(repo);
    await f.projects.register(repo);
  }

  await assert.rejects(
    f.start("relative/project", "relative"),
    /absolute repository path/,
  );

  assert.equal(f.store.all().length, 0);

  const task = await f.start(b, "Review [input]");

  await until(() => f.store.get(task.id, "owner").status === "waiting");
  const started = f.store.get(task.id, "owner");
  assert.equal(started.repository, b);
  assert.equal(started.workspace, b);

  assert.equal(
    (
      await git(started.workspace, [
        "rev-parse",
        "--path-format=absolute",
        "--git-common-dir",
      ])
    ).trim(),
    join(b, ".git").replaceAll("\\", "/"),
  );

  await control.interrupt("owner", task.id);

  const { task: resumed } = await control.send(
    "owner",
    task.id,
    "Continue [input]",
    "user",
  );

  assert.equal(resumed.repository, b);
  assert.equal(resumed.workspace, started.workspace);
  await until(() => f.store.get(task.id, "owner").status === "waiting");
  assert.equal(f.store.get(task.id, "owner").repository, b);
});

test("a plain folder grants only exact access and refreshes its cached Git state", async (t) => {
  const f = await fixture(t);
  const folder = join(f.dir, "notes");
  await mkdir(join(folder, "sub"), { recursive: true });

  expect(await f.projects.register(folder)).toMatchObject({
    repository: folder,
    kind: "repository",
  });

  assert.equal((await f.projects.listWithGit())[0]?.git, "none");
  assert.equal(await f.projects.resolve(folder), folder);

  await assert.rejects(
    f.projects.resolve(join(folder, "sub")),
    /outside allowed roots/,
  );

  // A previously registered folder may gain Git through a parent.
  execFileSync("git", ["init", "-q", f.dir]);
  assert.equal((await f.projects.listWithGit())[0]?.git, "none");

  const start = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(start + 11_000);
  assert.equal((await f.projects.listWithGit())[0]?.git, "no_commits");

  await rm(folder, { recursive: true });
  clock.mockReturnValue(start + 22_000);
  assert.equal((await f.projects.listWithGit())[0]?.git, undefined);
});

test("the panel retries a failed Git read in the background and keeps its last success", async (t) => {
  const { projects, repo, changed } = await fixture(t);
  await projects.register(await repo("retry"));
  changed.mockClear();

  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());

  const probe = vi
    .spyOn(gitProbes, "gitState")
    .mockRejectedValueOnce(new Error());

  const gitState = () => projects.currentWithGit()[0]?.git;
  await projects.prepareGit("panel");
  assert.equal(gitState(), undefined);

  clock.mockReturnValue(Date.now() + 10_000);
  await projects.prepareGit("panel");
  assert.equal(gitState(), undefined);
  await until(() => gitState() === "no_commits");

  probe.mockRejectedValueOnce(new Error());

  for (const expected of [undefined, "no_commits"]) {
    clock.mockReturnValue(Date.now() + 10_000);
    await projects.prepareGit("panel");
    assert.equal((await projects.listWithGit())[0]?.git, expected);
    assert.equal(gitState(), "no_commits");
  }

  expect(changed).toHaveBeenCalledExactlyOnceWith(false);
});

test("chat and activity use the last Git result while one expired read refreshes", async (t) => {
  const f = await removalFixture(t);
  const task = await f.task();
  const { id: task_id } = task;

  const changed = f.changed
    .mockClear()
    .mockImplementation(() => f.store.sharedChanged());

  // The selected task's model read also publishes a revision.
  await f.control.taskModels.read(task);

  const view = () =>
    f.ui("app_wait_for_updates", {
      view: { list: {}, chat: { task_id }, activity: { task_id } },
    });

  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());

  expect(await view()).toMatchObject({
    view: { projects: [{ git: "no_commits" }] },
  });

  const revision = f.store.revision("owner");
  firstCommit(f.repository);
  await git(f.repository, ["branch", "topic"]);
  const pending = Promise.withResolvers<"ready">();

  const probe = vi
    .spyOn(gitProbes, "gitState")
    .mockReturnValueOnce(pending.promise);

  clock.mockReturnValue(Date.now() + 10_000);

  for (const read of await Promise.all([view(), view()])) {
    expect(read).toMatchObject({
      revision,
      view: { projects: [{ git: "no_commits" }], chat: {}, activity: {} },
    });
  }

  await until(() => probe.mock.calls.length > 0);
  expect(probe).toHaveBeenCalledOnce();

  const started = await f.control.start(
    "owner",
    {
      provider: f.provider.id,
      repository: f.repository,
      description: "Review topic",
      workspace_strategy: "worktree",
      revision: "topic",
    },
    testHost,
  );

  assert.equal(started.workspace_strategy, "worktree");
  assert.equal(started.revision, "topic");
  pending.resolve("ready");
  await f.projects.listWithGit();
  expect(changed).toHaveBeenCalledExactlyOnceWith(false);

  expect(await view()).toMatchObject({
    view: { projects: [{ git: "ready" }] },
  });
});

test("registration rejects folders that are too broad or hold service data", async (t) => {
  const f = await fixture(t);
  const home = join(f.dir, "home");
  const data = join(f.dir, "data");
  await mkdir(join(home, "projects"), { recursive: true });
  await mkdir(join(data, "inner"), { recursive: true });

  vi.stubEnv("HOME", home);
  vi.stubEnv("SUBAGENT_PLATFORM_DATA", data);

  t.onTestFinished(() => {
    vi.unstubAllEnvs();
  });

  await assert.rejects(f.projects.register(home), /too broad/);
  await assert.rejects(f.projects.register(f.dir), /too broad/);
  await assert.rejects(f.projects.register("/"), /too broad/);

  await assert.rejects(
    f.projects.register(data),
    /Subagent Platform's own data/,
  );

  await assert.rejects(
    f.projects.register(join(data, "inner")),
    /Subagent Platform's own data/,
  );

  await f.projects.register(join(home, "projects"));

  // A name that only starts with dots is still inside its parent.
  const dotted = join(f.dir, "dotted");
  await mkdir(join(dotted, "..data"), { recursive: true });
  vi.stubEnv("SUBAGENT_PLATFORM_DATA", join(dotted, "..data"));

  await assert.rejects(
    f.projects.register(dotted),
    /Subagent Platform's own data/,
  );
});

test.skipIf(process.getuid?.() === 0)(
  "a folder the service can't read is not added, starts no task and takes no new turn",
  async (t) => {
    const f = await projectControl(t);
    const { control } = f;
    const blocked = join(f.dir, "blocked");
    const allowed = join(f.dir, "allowed");
    await mkdir(blocked);
    await mkdir(allowed);
    await blockDirectory(blocked);

    await assert.rejects(
      f.projects.register(blocked),
      process.platform === "darwin"
        ? /Can't access .*blocked\. On macOS, allow access in System Settings/
        : /Can't access .*blocked\. Check folder permissions for the account running the service/,
    );

    assert.deepEqual(f.projects.list(), []);
    await f.projects.register(allowed);

    const task = await f.start(allowed, "Plain folder task");

    await until(() => f.store.get(task.id, "owner").status === "completed");

    await blockDirectory(allowed);

    await assert.rejects(
      f.start(allowed, "Blocked at start"),
      /Can't access .*allowed/,
    );

    await assert.rejects(
      control.send("owner", task.id, "Continue", "user"),
      /Can't access .*allowed/,
    );
  },
);

test("known Git state joins the projects as they are now", async (t) => {
  const f = await fixture(t);

  const kept = await f.repo("kept");
  const removed = await f.repo("removed");
  const reregistered = await f.repo("reregistered");

  for (const repository of [kept, removed, reregistered]) {
    await f.projects.register(repository);
  }

  const known = await f.projects.listWithGit();
  assert.ok(known.every((project) => project.git));

  // Changes that land while a view waits on Git.
  f.projects.rename(kept, "Renamed");
  f.projects.remove(removed);
  await f.projects.register(reregistered, "parent");
  const added = await f.repo("added");
  await f.projects.register(added);

  assert.deepEqual(f.projects.currentWithGit(), [
    { repository: added, name: "added", kind: "repository" },
    {
      repository: kept,
      name: "Renamed",
      kind: "repository",
      git: "no_commits",
    },
    { repository: reregistered, name: "reregistered", kind: "parent" },
  ]);
});
