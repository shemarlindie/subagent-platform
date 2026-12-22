import { expect, test } from "vitest";

import {
  changeDirectoryCommand,
  gitInitCommand,
  projectApproved,
  projectDisplayName,
} from "./selectors.ts";

test("the Git setup command names its folder and survives shell quoting", () => {
  expect(gitInitCommand("/work/Bob's notes")).toBe(
    `git init '/work/Bob'\\''s notes'`,
  );

  expect(gitInitCommand("C:\\Bob's notes")).toBe("git init 'C:\\Bob''s notes'");

  expect(changeDirectoryCommand("\\\\server\\repo\\[Bob’s]")).toBe(
    "Set-Location -LiteralPath '\\\\server\\repo\\[Bob’’s]'",
  );
});

test("project names fall back to path basenames across path styles", () => {
  expect(projectDisplayName({ repository: "/workspaces/example/" })).toBe(
    "example",
  );

  expect(projectDisplayName({ repository: "C:\\workspaces\\example\\" })).toBe(
    "example",
  );
});

test("remaining parent grants cover children but never siblings", () => {
  for (const [repository, sep] of [
    ["/repos", "/"],
    ["C:\\repos", "\\"],
    ["\\\\host\\share\\repos", "\\"],
  ] as const) {
    const projects = [{ repository, kind: "parent" }];
    expect(projectApproved(projects, repository + sep + "a")).toBe(true);

    expect(projectApproved(projects, repository + "-other" + sep + "a")).toBe(
      false,
    );
  }

  expect(
    projectApproved([{ repository: "/repos", kind: "repository" }], "/repos/a"),
  ).toBe(false);
});
