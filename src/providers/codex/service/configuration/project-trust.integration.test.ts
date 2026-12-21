import { realpath, symlink } from "node:fs/promises";
import { join } from "node:path";

import { expect, it } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { directoryLink } from "../../../../../tests/support/links.ts";
import { copyCommittedRepository } from "../../../../../tests/support/repository-test-harness.ts";
import { git } from "../../../../core/service/features/workspaces/git.ts";
import { folderDecisionSource, trustedSkillProject } from "./project-trust.ts";

it("resolves linked checkout trust for project settings and skills", async (t) => {
  const dir = await realpath(await testDirectory(t, "skill-trust-"));
  const main = join(dir, "main");
  const workspace = join(dir, "linked");
  const alias = join(dir, "alias");
  await symlink(dir, alias, directoryLink);
  const saved = join(alias, "linked");
  await copyCommittedRepository(main);
  await git(main, ["worktree", "add", "--detach", workspace]);
  const projects = { [main]: { trust_level: "trusted" } };

  const override = {
    ...projects,
    [saved]: { trust_level: "trusted" },
    [workspace]: { trust_level: "untrusted" },
  };

  for (const cwd of [workspace, saved]) {
    expect(await folderDecisionSource(cwd, projects)).toEqual({
      source: main,
      choice: "trusted",
    });

    expect(await folderDecisionSource(cwd, override)).toEqual({
      source: workspace,
      choice: "untrusted",
    });
  }

  expect(await trustedSkillProject(saved, [], projects)).toBe(true);
  expect(await trustedSkillProject(saved, [], override)).toBe(false);

  expect(
    await trustedSkillProject(
      workspace,
      [{ disabledReason: "Untrusted" }],
      projects,
    ),
  ).toBe(false);

  const unrelated = join(dir, "unrelated");
  await copyCommittedRepository(unrelated);
  expect(await folderDecisionSource(unrelated, projects)).toBeUndefined();

  const entries = { [main]: { trust_level: "untrusted" } };

  expect(await folderDecisionSource(workspace, entries)).toEqual({
    source: main,
    choice: "untrusted",
  });
});
