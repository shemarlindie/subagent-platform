import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  appendFile,
  chmod,
  copyFile,
  mkdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { delimiter, join, resolve } from "node:path";
import { promisify } from "node:util";

import { test, type TestContext } from "vitest";

import { testDirectory } from "../../support/helpers.ts";
import { windowsCommand } from "../../support/windows-command.ts";

const exec = promisify(execFile);
const script = resolve("scripts/prepare-release.mjs");
const marketplace = ".agents/plugins/marketplace.json";
const claudeMarketplace = ".claude-plugin/marketplace.json";
const plugin = "plugins/codex/plugin.json";

/**
 * A main checkout at 0.1.0 with a bare origin. Its fake gh records its arguments
 * and lists the release pull request set in `env.GH_PR`, as "state\nnumber".
 */
async function fixture(t: TestContext) {
  const root = await realpath(await testDirectory(t, "prepare-"));

  const checkout = join(root, "checkout");
  const origin = join(root, "origin.git");
  const bin = join(root, "bin");
  const ghArgs = join(root, "gh-args");

  const env = {
    ...process.env,
    PATH: `${bin}${delimiter}${process.env.PATH}`,
    GH_ARGS: ghArgs,
    GH_PR: "",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
  };

  const git = (...args: string[]) =>
    exec("git", ["-C", checkout, ...args], { env });

  await mkdir(join(checkout, ".agents/plugins"), { recursive: true });
  await mkdir(join(checkout, "plugins/codex"), { recursive: true });
  await mkdir(join(checkout, ".claude-plugin"));

  await mkdir(join(checkout, "plugins/claude-code/.claude-plugin"), {
    recursive: true,
  });

  await mkdir(bin);

  const files = {
    "package.json": {
      name: "pkg",
      version: "0.1.0",
      repository: { url: "git+https://github.com/owner/pkg.git" },
    },
    "package-lock.json": {
      name: "pkg",
      version: "0.1.0",
      lockfileVersion: 3,
      requires: true,
      packages: { "": { name: "pkg", version: "0.1.0" } },
    },
    [plugin]: { name: "pkg", version: "0.1.0" },
    "plugins/codex/package.json": { name: "@pkg/codex-plugin" },
    "plugins/claude-code/.claude-plugin/plugin.json": { name: "pkg" },
    "plugins/claude-code/package.json": { name: "@pkg/claude-code-plugin" },
  };

  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(checkout, name), JSON.stringify(content, null, 2));
  }

  // The real marketplaces, whose entries and formatting the script must keep.
  await copyFile(marketplace, join(checkout, marketplace));
  await copyFile(claudeMarketplace, join(checkout, claudeMarketplace));

  await writeFile(
    join(checkout, "CHANGELOG.md"),
    "# Changelog\n\nIntro.\n\n## 0.1.0\n\nFirst.\n",
  );

  if (process.platform === "win32") {
    await windowsCommand(
      join(bin, "gh.exe"),
      'File.WriteAllText(Environment.GetEnvironmentVariable("GH_ARGS"),string.Join("\\n",args)+"\\n");if(args[1]=="list")Console.Write(Environment.GetEnvironmentVariable("GH_PR"));',
    );
  } else {
    await writeFile(
      join(bin, "gh"),
      '#!/bin/sh\nprintf "%s\\n" "$@" > "$GH_ARGS"\nif [ "$2" = list ]; then printf "%s" "$GH_PR"; fi\n',
    );

    await chmod(join(bin, "gh"), 0o755);
  }

  await exec("git", ["init", "-q", "--bare", "-b", "main", origin]);
  // Detached maintenance after a push can race removal of the bare repository.
  await exec("git", ["-C", origin, "config", "receive.autoGC", "false"]);

  await exec("git", ["init", "-q", "-b", "main", checkout]);
  await git("add", ".");
  await git("commit", "-qm", "initial");
  await git("remote", "add", "origin", origin);
  await git("tag", "v0.1.0");
  await git("push", "-q", "-u", "origin", "main", "v0.1.0");

  return {
    checkout,
    env,
    git,
    ghArgs,
    notes: (text: string) => appendFile(join(checkout, "CHANGELOG.md"), text),
    /** Runs the script, answering its confirmation before it commits. */
    prepare: (arg?: string, answer = "y\n") => {
      const run = exec(process.execPath, [script, ...(arg ? [arg] : [])], {
        cwd: checkout,
        env,
      });

      run.child.stdin?.end(answer);

      return run;
    },
  };
}

test("drafts the notes and opens a draft PR whose one commit sets every version", async (t) => {
  const { git, ghArgs, prepare } = await fixture(t);

  for (const message of [
    "feat(panel): add a setting",
    "docs: explain it",
    "perf(panel): render faster",
    "feat(mcp)!: rename a tool",
    "refactor: rework\n\nBREAKING CHANGE: drops a setting",
  ]) {
    await git("commit", "-q", "--allow-empty", "-m", message);
  }

  await git("push", "-q");

  await prepare("0.2.0-beta.1");

  const branch = "origin/chore/release-v0.2.0-beta.1";

  const show = async (path: string) =>
    (await git("show", `${branch}:${path}`)).stdout;

  assert.equal(
    (await git("log", "--format=%s", `main..${branch}`)).stdout,
    "chore(release): v0.2.0-beta.1\n",
  );

  assert.equal(
    (await git("diff", "--name-only", "main", branch)).stdout,
    `.agents/plugins/marketplace.json
.claude-plugin/marketplace.json
CHANGELOG.md
package-lock.json
package.json
plugins/codex/plugin.json
`,
  );

  // Breaking commits of any type are listed only under Breaking changes.
  // Features and Fixes list feat and fix commits or say None. Performance
  // lists perf commits.
  assert.equal(
    await show("CHANGELOG.md"),
    `# Changelog

Intro.

## 0.2.0-beta.1

### Breaking changes

- Rework
- Rename a tool

### Features

- Add a setting

### Performance

- Render faster

### Fixes

None

## 0.1.0

First.
`,
  );

  for (const path of ["package.json", plugin]) {
    assert.equal(JSON.parse(await show(path)).version, "0.2.0-beta.1");
  }

  const lock = JSON.parse(await show("package-lock.json"));
  assert.equal(lock.packages[""].version, "0.2.0-beta.1");

  // The first release adds the plugin and leaves every other line alone.
  assert.match(
    (await git("diff", "--numstat", "main", branch, "--", marketplace)).stdout,
    /^\d+\t0\t/,
  );

  assert.deepEqual(JSON.parse(await show(marketplace)).plugins[0], {
    name: "pkg",
    source: {
      source: "npm",
      package: "@pkg/codex-plugin",
      version: "0.2.0-beta.1",
    },
    category: "Coding",
  });

  assert.deepEqual(JSON.parse(await show(claudeMarketplace)).plugins[0], {
    name: "pkg",
    source: {
      source: "npm",
      package: "@pkg/claude-code-plugin",
      version: "0.2.0-beta.1",
    },
    category: "development",
  });

  const gh = await readFile(ghArgs, "utf8");

  assert.deepEqual(gh.split("\n").slice(0, 9), [
    "pr",
    "create",
    "--base",
    "main",
    "--head",
    "chore/release-v0.2.0-beta.1",
    "--draft",
    "--title",
    "chore(release): v0.2.0-beta.1",
  ]);

  assert.ok(
    gh.includes(
      "https://github.com/owner/pkg/blob/chore/release-v0.2.0-beta.1/CHANGELOG.md#020-beta1",
    ),
    gh,
  );
});

test("picks the next version from the commits since the last release", async (t) => {
  const { git, prepare } = await fixture(t);

  /** Adds commits on main and prepares, returning the release branch. */
  const next = async (...messages: string[]) => {
    await git("switch", "-q", "main");

    for (const message of messages) {
      await git("commit", "-q", "--allow-empty", "-m", message);
    }

    await git("push", "-q", "origin", "main", "--tags");
    await prepare("--yes", "");

    return (await git("branch", "--show-current")).stdout.trim();
  };

  assert.equal(await next("fix: a fix"), "chore/release-v0.1.1");
  assert.equal(await next("feat: a feature"), "chore/release-v0.2.0");

  /** Tags main as released, as the Release workflow and merge would. */
  const release = async (tag: string) => {
    await git("switch", "-q", "main");
    await git("tag", tag);
  };

  // Before 1.0, a breaking change bumps the minor version.
  await release("v0.2.0");

  assert.equal(await next("refactor!: drop a setting"), "chore/release-v0.3.0");

  await release("v1.0.0");

  assert.equal(
    await next(
      "fix: a fix",
      "refactor: rework\n\nBREAKING CHANGE: drops a setting",
    ),
    "chore/release-v2.0.0",
  );

  // A squashed release pull request leaves the tag off main.
  await git("tag", "v2.0.0");
  await git("switch", "-q", "main");
  await git("merge", "-q", "--squash", "chore/release-v2.0.0");
  await git("commit", "-qm", "chore(release): v2.0.0 (#1)");

  assert.equal(await next("fix: a fix"), "chore/release-v2.0.1");

  // A later release changes only the listed versions.
  assert.equal(
    (
      await git(
        "diff",
        "--numstat",
        "main",
        "--",
        marketplace,
        claudeMarketplace,
      )
    ).stdout,
    `1\t1\t${marketplace}\n1\t1\t${claudeMarketplace}\n`,
  );
});

test("releases the next version after a published one's pull request is closed", async (t) => {
  const { env, git, prepare } = await fixture(t);

  await git("commit", "-q", "--allow-empty", "-m", "feat: a feature");
  await git("push", "-q");
  await prepare("0.2.0");
  await git("tag", "v0.2.0");
  await git("push", "-q", "origin", "v0.2.0");
  env.GH_PR = "CLOSED\n1";

  await git("switch", "-q", "main");
  await git("commit", "-q", "--allow-empty", "-m", "fix: a fix");
  await git("push", "-q");
  await prepare();

  // The feature is in v0.2.0, so only the fix counts toward the version. The
  // notes cover both, since main never listed v0.2.0.
  assert.match(
    (await git("show", "origin/chore/release-v0.2.1:CHANGELOG.md")).stdout,
    /## 0\.2\.1\n\n### Features\n\n- A feature\n\n### Fixes\n\n- A fix\n\n## 0\.1\.0/,
  );
});

test("keeps notes already written", async (t) => {
  const { git, notes, prepare } = await fixture(t);
  await notes("\n## 0.2.0\n\nNotes.\n");

  await prepare("0.2.0");

  assert.equal(
    (await git("show", "origin/chore/release-v0.2.0:CHANGELOG.md")).stdout,
    "# Changelog\n\nIntro.\n\n## 0.1.0\n\nFirst.\n\n## 0.2.0\n\nNotes.\n",
  );
});

test("changes nothing when it refuses and keeps only the notes when declined", async (t) => {
  const { checkout, env, git, notes, prepare } = await fixture(t);

  const refusal = (version?: string) =>
    prepare(version, "n\n").then(
      () => assert.fail("prepare-release succeeded"),
      (error: { stderr: string }) => error.stderr,
    );

  // Declining restores the version files and keeps the drafted notes.
  assert.match(await refusal(), /Cancelled/);

  assert.equal(
    (await git("status", "--porcelain")).stdout,
    " M CHANGELOG.md\n",
  );

  await git("checkout", "CHANGELOG.md");
  assert.match(await refusal("0.1.0"), /already at 0\.1\.0/);

  await git("tag", "v0.3.0");
  assert.match(await refusal("0.3.0"), /v0\.3\.0 is already released/);

  await writeFile(join(checkout, "extra"), "");
  assert.match(await refusal("0.2.0"), /Commit or discard/);

  await notes("\n## 0.2.0\n\nNotes.\n");
  assert.match(await refusal("0.2.0"), /Commit or discard/);

  // A newer release tag that main doesn't contain or list.
  const side = await git(
    "commit-tree",
    "HEAD^{tree}",
    "-p",
    "HEAD",
    "-m",
    "side",
  );

  await git("tag", "v0.4.0", side.stdout.trim());
  assert.match(await refusal("0.5.0"), /only local/);

  await git("push", "-q", "origin", "v0.4.0");
  assert.match(await refusal("0.5.0"), /Check whether/);

  env.GH_PR = "MERGED\n1";
  assert.match(await refusal("0.5.0"), /Check whether/);

  env.GH_PR = "OPEN\n1";
  assert.match(await refusal("0.5.0"), /#1 is still open/);

  assert.equal((await git("branch", "--list", "chore/*")).stdout, "");
});
