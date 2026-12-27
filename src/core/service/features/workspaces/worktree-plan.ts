import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";

import {
  commonDirectory,
  gitWorktrees,
  missingCheckout,
  verifiedCommonDirectory,
} from "./checkout.ts";
import { git } from "./git.ts";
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
