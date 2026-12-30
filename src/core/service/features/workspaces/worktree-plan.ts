import { createHash } from "node:crypto";
import { readdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  commonDirectory,
  gitWorktrees,
  missingCheckout,
  verifiedCommonDirectory,
} from "./checkout.ts";
import { git, gitPointer } from "./git.ts";
import { branchTip } from "./workspace-deletion.ts";

export interface WorkspacePlan {
  workspace: string;
  branch?: string;
  commit?: string;
  filter?: string;
}

/** Only a configured checkout driver can run a smudge or process command. */
export async function filterVersion(repository: string) {
  const filters = await git(repository, [
    "config",
    "--null",
    "--get-regexp",
    "^filter\\..*\\.(smudge|process)$",
  ]).catch((error: unknown) => {
    if ((error as { code?: number }).code === 1) return "";
    throw error;
  });

  return filters
    ? createHash("sha256").update(filters).digest("hex")
    : undefined;
}

/** A recorded checkout must still belong to the source or have a verified restore point. */
export async function inspectExisting(
  repository: string,
  workspace: string,
  branch: string,
  baseCommit?: string,
): Promise<WorkspacePlan> {
  if (await missingCheckout(workspace)) {
    const commit = (await branchTip(repository, branch)) ?? baseCommit;

    if (!commit) {
      throw new Error("The task has no base commit to recreate its branch.");
    }

    await git(repository, [
      "rev-parse",
      "--verify",
      "--end-of-options",
      commit + "^{commit}",
    ]);

    return {
      workspace,
      branch,
      commit,
      filter: await filterVersion(repository),
    };
  }

  await verifyWorktree(repository, workspace);

  return { workspace, branch };
}

/** A forced restore replaces Git's index even if the original checkout just moved. */
export async function replaceableRegistration(
  repository: string,
  workspace: string,
  branch: string,
) {
  const registrations = await gitWorktrees(repository);
  const saved = registrations.find((row) => row.path === workspace);

  if (
    (saved && saved.branch !== branch) ||
    registrations.some((row) => row.branch === branch && row !== saved)
  ) {
    throw new Error(
      "The worktree changed branches or moved. Check its Git registration.",
    );
  }

  if (!saved) return false;
  const root = join(await commonDirectory(repository), "worktrees");

  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const admin = join(root, entry.name);
    const back = await gitPointer(join(admin, "gitdir")).catch(() => undefined);
    if (!back || resolve(admin, back) !== join(workspace, ".git")) continue;

    await git(repository, [
      `--git-dir=${admin}`,
      "diff-index",
      "--cached",
      "--quiet",
      "--ignore-submodules=none",
      "HEAD",
      "--",
    ]).catch((cause: unknown) => {
      throw new Error(
        `Cannot safely replace the index at ${workspace}. Check for staged changes or restore the moved folder.`,
        { cause },
      );
    });

    return true;
  }

  throw new Error("Cannot verify the missing worktree's Git registration.");
}

/** Check the registered Git worktree and its on-disk identity together. */
export async function verifyWorktree(repository: string, workspace: string) {
  const [worktrees, common] = await Promise.all([
    gitWorktrees(repository),
    commonDirectory(repository),
  ]);

  if (
    (await realpath(workspace)) !== workspace ||
    !worktrees.slice(1).some((row) => row.path === workspace) ||
    !(await verifiedCommonDirectory(workspace, [common]))
  ) {
    throw new Error(
      "The task worktree no longer belongs to this project. Verify both paths and retry.",
    );
  }
}
