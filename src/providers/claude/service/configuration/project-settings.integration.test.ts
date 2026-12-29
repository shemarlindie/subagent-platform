import { mkdir, realpath, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it, vi, type TestContext } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { directoryLink } from "../../../../../tests/support/links.ts";
import { copyCommittedRepository } from "../../../../../tests/support/repository-test-harness.ts";
import { git } from "../../../../core/service/features/workspaces/git.ts";
import { checkChangedReads } from "../../../../core/service/platform/filesystem/regular-file-test-harness.ts";
import { claudeProjectSettings } from "./project-settings.ts";

vi.mock("node:fs/promises", { spy: true });

/** Compare an approved repository with a generated checkout. */
async function comparison(t: TestContext) {
  const root = await realpath(await testDirectory(t, "claude-settings-"));
  const repository = join(root, "main");
  const workspace = join(root, "generated");
  const { inspect } = claudeProjectSettings(() => {});

  const approval = {
    provider: "claude",
    repository,
    version: "1",
    servers: true,
  };

  return {
    inspect,
    context: { repository, workspace, approval, settings: {} },
  };
}

it("a generated worktree with different restrictions needs review before checkout and after creation", async (t) => {
  const { inspect, context } = await comparison(t);
  const { repository, workspace } = context;
  const file = ".claude/settings.json";

  await copyCommittedRepository(repository, {
    [file]: JSON.stringify({ permissions: { deny: ["Read(./local)"] } }),
  });

  const commit = (await git(repository, ["rev-parse", "HEAD"])).trim();
  expect((await inspect({ ...context, commit })).exception).toBeUndefined();
  await writeFile(join(repository, file), "{}");
  const before = await inspect({ ...context, commit });
  expect(before.exception).toBeTruthy();
  expect(before.settings && before.servers).toBe(true);
  await git(repository, ["worktree", "add", "--detach", workspace, commit]);
  expect((await inspect(context)).exception).toBe(before.exception);
  await writeFile(join(workspace, file), "{");
  await expect(inspect(context)).rejects.toThrow(/could not be verified/);

  expect(
    await inspect({ ...context, settings: { claude_code_settings: false } }),
  ).toMatchObject({ settings: false, servers: false, review: undefined });
});

it("a changed settings file cannot count as a match even when its JSON still agrees", async (t) => {
  const { inspect, context } = await comparison(t);
  const { repository, workspace } = context;
  const file = ".claude/settings.local.json";
  const path = join(workspace, file);
  const json = '{"enabled":true}';

  await mkdir(join(repository, ".claude"), { recursive: true });
  await mkdir(join(workspace, ".claude"), { recursive: true });
  await writeFile(path, json);
  expect((await inspect(context)).exception).toBeTruthy();
  await writeFile(join(repository, file), json);
  await writeFile(path, json.padEnd(1024 * 1024));
  expect((await inspect(context)).exception).toBeUndefined();
  await writeFile(path, json.padEnd(1024 * 1024 + 1));

  const rejected = async () => {
    await expect(inspect(context)).rejects.toThrow(
      /Verify the Claude settings file/,
    );
  };

  await rejected();
  await writeFile(path, json);
  await checkChangedReads(join(repository, file), json + " ", rejected);

  const settings = join(workspace, ".claude");
  await rename(settings, join(workspace, "aside"));
  await symlink(join(repository, ".claude"), settings, directoryLink);
  await rejected();
});
