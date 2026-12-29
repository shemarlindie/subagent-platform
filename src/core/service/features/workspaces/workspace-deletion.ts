import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import type { PathSymlink } from "../../../shared/filesystem/path-contract.ts";
import type { RetainedWorktree } from "../../../shared/tasks/deletion-contract.ts";
import type { Task } from "../../../shared/tasks/model.ts";
import { entryAt } from "../../platform/filesystem/entry-at.ts";
import { pathSymlinks } from "../../platform/filesystem/path-symlinks.ts";
import { commonDirectory, missingCheckout } from "./checkout.ts";
import { git, gitRepositoryRoot, gitWorkTreeRoot } from "./git.ts";

type WorkspaceDeletion = {
  version: string;
  worktree?: string;
  worktreeSymlinks?: PathSymlink[];
  branch?: string;
  branchTip?: string;
  retained?: RetainedWorktree;
};

/** Verifies the task still owns the worktree and branch selected for removal. */
export async function workspaceDeletion(
  task: Task,
  managedRoot: string,
): Promise<WorkspaceDeletion> {
  if (
    task.workspace_strategy !== "worktree" ||
    (!task.workspace && !task.branch)
  ) {
    return { version: "none" };
  }

  const { repository } = task;
  const root = resolve(managedRoot);

  if (
    !task.workspace ||
    !task.branch ||
    dirname(resolve(task.workspace)) !== root
  ) {
    return retain(task, await missingCheckout(repository));
  }

  if (!(await isCheckoutRoot(repository))) return retain(task, true);

  const expectedPath = resolve(task.workspace);

  const entry = await entryAt(task.workspace);
  const repositoryIdentity = await lstat(repository);
  const repositoryCommon = await commonDirectory(repository);
  const commonIdentity = await lstat(repositoryCommon);
  let worktree: string | undefined;

  if (entry) {
    if (!entry.isDirectory() || task.workspace_removed) {
      throw new Error(
        "The task's worktree was replaced or linked. It cannot be deleted safely.",
      );
    }

    const actual = await realpath(task.workspace);

    if (
      actual !== join(await realpath(root), basename(expectedPath)) ||
      (await gitRepositoryRoot(actual)) !== actual
    ) {
      throw new Error("The task's worktree location changed.");
    }

    const [branch, common] = await Promise.all([
      git(actual, ["symbolic-ref", "--quiet", "HEAD"]),
      commonDirectory(actual),
    ]);

    if (
      branch.trim() !== `refs/heads/${task.branch}` ||
      common !== repositoryCommon
    ) {
      throw new Error(
        "The worktree now belongs to a different branch or repository.",
      );
    }

    worktree = actual;
  }

  const tip = await branchTip(repository, task.branch);
  const worktreeSymlinks = await pathSymlinks(task.workspace);

  if (tip && task.branch_deleted) {
    throw new Error(
      "The task's deleted branch was recreated. It will be kept.",
    );
  }

  return {
    worktree,
    worktreeSymlinks,
    branch: tip ? task.branch : undefined,
    branchTip: tip,
    version: createHash("sha256")
      .update(
        JSON.stringify([
          repository,
          repositoryIdentity.dev,
          repositoryIdentity.ino,
          repositoryCommon,
          commonIdentity.dev,
          commonIdentity.ino,
          expectedPath,
          entry?.dev,
          entry?.ino,
          task.branch,
          tip,
          worktreeSymlinks,
        ]),
      )
      .digest("hex"),
  };
}

/** Git can discover another repository through a redirect or an enclosing checkout. */
async function isCheckoutRoot(repository: string) {
  return (
    !(await missingCheckout(repository)) &&
    (await realpath(repository)) === repository &&
    (await gitWorkTreeRoot(repository)) === repository
  );
}

/** Keep the recorded resources without changing Git. */
function retain(task: Task, missing: boolean) {
  const retained: RetainedWorktree = {
    ...(missing && { missingCheckout: true }),
    ...(!task.workspace_removed ? { worktree: task.workspace } : {}),
    ...(!task.branch_deleted ? { branch: task.branch } : {}),
  };

  return { retained, version: JSON.stringify(retained) };
}

export async function branchTip(repository: string, branch: string) {
  return git(repository, [
    "rev-parse",
    "--verify",
    "--quiet",
    `refs/heads/${branch}`,
  ]).then(
    (value) => value.trim(),
    (error: unknown) => {
      if ((error as { code?: unknown }).code === 1) return undefined;
      throw error;
    },
  );
}
