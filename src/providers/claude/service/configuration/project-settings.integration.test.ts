import { realpath, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { directoryLink } from "../../../../../tests/support/links.ts";
import { copyCommittedRepository } from "../../../../../tests/support/repository-test-harness.ts";
import { git } from "../../../../core/service/features/workspaces/git.ts";
import { claudeProjectSettings } from "./project-settings.ts";

it("a generated worktree with different restrictions needs review before checkout and after creation", async (t) => {
  const dir = await realpath(await testDirectory(t, "claude-worktree-"));
  const repository = join(dir, "main");
  const workspace = join(dir, "generated");
  const { inspect } = claudeProjectSettings(() => {});

  const approval = {
    provider: "claude",
    repository,
    version: "1",
    servers: true,
  };

  const context = { repository, workspace, approval, settings: {} };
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

  await writeFile(join(workspace, file), "{}");
  const local = ".claude/settings.local.json";
  const json = '{"enabled":true}';
  await writeFile(join(workspace, local), json.padEnd(1024 * 1024));
  expect((await inspect(context)).exception).toBeTruthy();
  await writeFile(join(repository, local), json);
  expect((await inspect(context)).exception).toBeUndefined();

  const invalid = /Verify the Claude settings file/;
  await writeFile(join(workspace, local), json.padEnd(1024 * 1024 + 1));
  await expect(inspect(context)).rejects.toThrow(invalid);

  const settings = join(workspace, ".claude");
  await rename(settings, join(workspace, "aside"));
  await symlink(join(repository, ".claude"), settings, directoryLink);
  await expect(inspect(context)).rejects.toThrow(invalid);

  expect(
    await inspect({ ...context, settings: { claude_code_settings: false } }),
  ).toMatchObject({ settings: false, servers: false, review: undefined });
});
