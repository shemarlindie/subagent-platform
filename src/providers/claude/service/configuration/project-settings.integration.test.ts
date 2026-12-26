import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { projectFixture } from "../../../../core/service/features/projects/projects-test-harness.ts";
import { git } from "../../../../core/service/features/workspaces/git.ts";
import { claudeProjectSettings } from "./project-settings.ts";

it("a generated worktree with different restrictions needs review before checkout and after creation", async (t) => {
  const { repo, dir } = await projectFixture(t);
  const repository = await realpath(await repo("main"));
  const workspace = join(dir, "generated");
  const { inspect } = claudeProjectSettings(() => {});

  const approval = {
    provider: "claude",
    repository,
    version: "1",
    servers: true,
  };

  const context = { repository, workspace, approval, settings: {} };
  const file = join(repository, ".claude", "settings.json");
  await mkdir(join(repository, ".claude"));

  await writeFile(
    file,
    JSON.stringify({ permissions: { deny: ["Read(./local)"] } }),
  );

  await git(repository, ["add", ".claude"]);

  await git(repository, [
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-qm",
    "limits",
  ]);

  const commit = (await git(repository, ["rev-parse", "HEAD"])).trim();
  expect((await inspect({ ...context, commit })).exception).toBeUndefined();
  await writeFile(file, "{}");
  const before = await inspect({ ...context, commit });
  expect(before.exception).toBeTruthy();
  expect(before.settings && before.servers).toBe(true);
  await git(repository, ["worktree", "add", "--detach", workspace, commit]);
  expect((await inspect(context)).exception).toBe(before.exception);
  await writeFile(join(workspace, ".claude/settings.json"), "{");
  await expect(inspect(context)).rejects.toThrow(/could not be verified/);

  expect(
    await inspect({ ...context, settings: { claude_code_settings: false } }),
  ).toMatchObject({ settings: false, servers: false, review: undefined });
});
