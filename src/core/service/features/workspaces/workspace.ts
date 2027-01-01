import { mkdir, opendir, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";

import { type Task } from "../../../shared/tasks/model.ts";
import { generateTaskTitle } from "../../../shared/tasks/task-title.ts";
import {
  entryAt,
  isMissingPathError,
} from "../../platform/filesystem/entry-at.ts";
import { logError, logEvent } from "../../platform/logging/logger.ts";
import {
  missingCheckout,
  ownCommonDirectory,
  worktreeMain,
} from "./checkout.ts";
import {
  branchTip,
  git,
  gitState,
  gitWorkTreeRoot,
  WORKTREE_NEEDS_GIT,
} from "./git.ts";
import { workspaceDeletion } from "./workspace-deletion.ts";
import { worktreeChanges } from "./worktree-changes.ts";
import {
  filterVersion,
  inspectExisting,
  replaceableRegistration,
  verifyWorktree,
  type WorkspacePlan,
} from "./worktree-plan.ts";

/** Whether `path` is `parent` or inside it. A name like `..notes` is inside. */
export const within = (parent: string, path: string) => {
  const child = relative(parent, path);

  return child !== ".." && !child.startsWith(`..${sep}`) && !isAbsolute(child);
};

/** Network paths can carry a prefix, as in `\\?\UNC\server\share`. */
export const withoutUncPrefix = (path: string) =>
  path.replace(/^\\\\[?.]\\UNC\\/i, "\\\\");

/**
 * Whether an absolute path names a Windows network location outside every
 * `trusted` folder. Resolving one contacts its host, so check it first. This
 * compares names only and can't see a mapped drive or a local link to a share.
 */
export function untrustedNetworkPath(path: string, trusted: string[]) {
  const target = withoutUncPrefix(path);

  return (
    /^\\\\(?![?.]\\[a-z]:)/i.test(target) &&
    !trusted.some((folder) => within(withoutUncPrefix(folder), target))
  );
}

/** A task destination the caller must change or get approved. */
export class ProjectTargetError extends Error {
  override name = "ProjectTargetError";
}

/** A folder inside a Git repository, where a task needs the repository's root. */
export class SubfolderError extends ProjectTargetError {
  override name = "SubfolderError";

  constructor(root: string) {
    super(
      `This folder is inside the Git repository ${root}. Use ${root} instead.`,
    );
  }
}

const notApproved = {
  project:
    "This project was removed or hasn't been approved. Add it to continue.",
  folderWithoutGit:
    "This folder isn't covered by its parent folder's approval, which only includes Git repositories. Add this folder separately to continue.",
};

/** The access check found no grant for this canonical destination. */
export class RepositoryNotApproved extends ProjectTargetError {
  override name = "RepositoryNotApproved";

  constructor(
    readonly repository: string,
    reason: keyof typeof notApproved = "project",
  ) {
    super(notApproved[reason]);
  }
}

/**
 * A folder's real path, once the service can read it. macOS privacy controls
 * and file permissions both surface here, so the user learns what to change.
 */
export async function accessibleRealpath(path: string) {
  if (!isAbsolute(path)) {
    throw new ProjectTargetError("Use an absolute folder path.");
  }

  try {
    const actual = await realpath(path);

    if (!(await stat(actual)).isDirectory()) {
      throw new ProjectTargetError(`${path} isn't a folder.`);
    }

    await (await opendir(actual)).close();

    return actual;
  } catch (error) {
    if (isMissingPathError(error)) {
      throw new ProjectTargetError(
        `${path} doesn't exist. Check the path or restore the folder.`,
        { cause: error },
      );
    }

    const code = (error as NodeJS.ErrnoException).code;

    if (code === "EPERM" || code === "EACCES") {
      throw new Error(
        process.platform === "darwin"
          ? `Can't access ${path}. On macOS, allow access in System Settings > Privacy & Security > Files & Folders, then try again.`
          : `Can't access ${path}. Check folder permissions for the account running the service.`,
        { cause: error },
      );
    }

    throw error;
  }
}

/**
 * A worktree folder and branch name: the title as a slug, then the task's
 * UUID, cut to `idLength` characters when given.
 */
function worktreeName(t: Task, idLength?: number) {
  const id = t.id.replace(/^task_/, "").slice(0, idLength);

  // Renaming a waiting task must not move the checkout shown in its review.
  const slug = generateTaskTitle(t.description)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "");

  return slug ? `${slug}-${id}` : id;
}

/** Real paths of the roots the service can still reach. Others grant nothing. */
const realRoots = (roots: string[]) =>
  Promise.all(
    roots.map(async (root) => {
      try {
        return await realpath(root);
      } catch (error) {
        // A removed or blocked project must not block other approvals or grant
        // access.
        const code = (error as NodeJS.ErrnoException).code;

        if (
          isMissingPathError(error) ||
          code === "EPERM" ||
          code === "EACCES"
        ) {
          return undefined;
        }

        throw error;
      }
    }),
  );

export class Workspaces {
  /** The last operation queued for each repository, by common Git directory. */
  private queues = new Map<string, Promise<unknown>>();

  /** `exactRoots` lists the roots that can run without Git. */
  constructor(
    public root: string,
    public allowedRoots: string[],
    public exactRoots: string[] = [],
  ) {}

  async repository(path: string) {
    return (await this.access(path)).repository;
  }

  /** Only a registered main checkout can cover a linked checkout outside task storage. */
  async approvedMain(repository: string, roots = this.exactRoots) {
    if (!roots.length || within(this.root, repository)) return;

    return worktreeMain(repository, roots).catch(() => undefined);
  }

  /** Return the grant used for this check so callers can recheck it at commit. */
  async access(path: string) {
    const actual = await accessibleRealpath(path);
    const { allowedRoots, exactRoots } = this;
    const roots = await realRoots(allowedRoots);
    const exact = exactRoots.filter((root) => roots.includes(root));
    const registered = exact.includes(actual);

    const belowParent = allowedRoots.some((path, index) => {
      const root = roots[index];

      return (
        root !== undefined && !exactRoots.includes(path) && within(root, actual)
      );
    });

    let inheritedFrom: string | undefined;

    if (!registered && !belowParent) {
      inheritedFrom = await this.approvedMain(actual, exact);

      if (!inheritedFrom) throw new RepositoryNotApproved(actual);
    }

    // Only an exact approved root may run without Git.
    const root = await gitWorkTreeRoot(actual);

    if (!root && !registered) {
      throw new RepositoryNotApproved(actual, "folderWithoutGit");
    }

    if (root && root !== actual) throw new SubfolderError(root);

    return { repository: actual, inheritedFrom };
  }

  /**
   * Adds or removes worktrees and their branches one at a time per repository,
   * even after an earlier operation fails. Git reads every worktree's metadata
   * for these, and fails if another is still being written. `run` includes the
   * checks it relies on, since it can wait.
   */
  private async exclusive<T>(repository: string, run: () => Promise<T>) {
    const key = (await ownCommonDirectory(repository)) ?? repository;
    const prior = this.queues.get(key) ?? Promise.resolve();

    const result = prior.then(run, run).finally(() => {
      if (this.queues.get(key) === result) this.queues.delete(key);
    });

    this.queues.set(key, result);

    return result;
  }

  private checkManagedPath(workspace: string) {
    if (!within(this.root, workspace) || workspace === this.root) {
      throw new Error("The managed worktree path could not be verified.");
    }
  }

  /** Resolve a file only against the approved checkout or its existing task worktree. */
  async workspaceForRead(task: Task) {
    const { workspace, repository } = task;
    if (!workspace) throw new Error("The task has no workspace yet.");

    if (task.workspace_removed || (await missingCheckout(workspace))) {
      throw new Error("The task workspace was removed.");
    }

    if ((await this.repository(repository)) !== repository) {
      throw new Error("The task repository changed.");
    }

    if (task.workspace_strategy === "worktree") {
      this.checkManagedPath(workspace);
      await verifyWorktree(repository, workspace);
    } else if (workspace !== repository) {
      throw new Error("The task workspace changed.");
    }

    return workspace;
  }

  /** Pin the checkout and commit before approval. A recorded workspace must still belong to the project. */
  async plan(
    t: Task,
    branchPrefix: string,
    claimed: (branch: string, workspace: string) => boolean,
  ): Promise<WorkspacePlan> {
    if (t.workspace_strategy === "worktree" && t.workspace) {
      const { workspace, branch } = t;

      this.checkManagedPath(workspace);
      if (!branch) throw new Error("The managed worktree has no branch.");

      return inspectExisting(t.repository, workspace, branch, t.base_commit);
    }

    t.repository = await this.repository(t.repository);

    const baseCommit =
      (await gitState(t.repository)) === "ready"
        ? (
            await git(t.repository, [
              "rev-parse",
              "--verify",
              "--end-of-options",
              `${t.revision}^{commit}`,
            ]).catch((cause: unknown) => {
              throw new Error(
                `Git can't find a commit for ${t.revision} in this project. Check the branch or commit name.`,
                { cause },
              );
            })
          ).trim()
        : undefined;

    if (t.workspace_strategy === "current_repo") {
      return { workspace: t.repository, commit: baseCommit };
    }

    if (!baseCommit) throw new Error(WORKTREE_NEEDS_GIT);

    const short = worktreeName(t, 6);
    const shortPath = join(this.root, short);

    const taken =
      claimed(`${branchPrefix}${short}`, shortPath) ||
      !!(await entryAt(shortPath)) ||
      !!(await branchTip(t.repository, `${branchPrefix}${short}`));

    const name = taken ? worktreeName(t) : short;

    if (taken) {
      logEvent("info", "worktree.short_name_taken", {
        task_id: t.id,
        short_name: short,
      });
    }

    const branch = (
      await git(t.repository, [
        "check-ref-format",
        "--branch",
        `${branchPrefix}${name}`,
      ]).catch(() => {
        throw new Error(`Invalid worktree branch name: ${branchPrefix}${name}`);
      })
    ).trim();

    return {
      workspace: join(this.root, name),
      commit: baseCommit,
      branch,
      filter: await filterVersion(t.repository),
    };
  }

  /** Create or restore only the reviewed checkout. Keep the original base when reusing a branch. */
  async materialize(t: Task, plan: WorkspacePlan, check?: () => void) {
    const { repository } = t;
    const { workspace, branch, commit, filter } = plan;

    if (!branch) {
      t.workspace = workspace;
      if (commit) t.base_commit = commit;

      return;
    }

    if (!commit) throw new Error(WORKTREE_NEEDS_GIT);
    await mkdir(this.root, { recursive: true, mode: 0o700 });

    const from = await this.exclusive(repository, async () => {
      const add = ["worktree", "add"];
      let from: "branch" | "base" | undefined;

      if (t.workspace) {
        const tip = await branchTip(repository, branch);

        if ((tip ?? t.base_commit) !== commit) {
          throw new Error("The worktree revision changed. Review it again.");
        }

        if (await replaceableRegistration(repository, workspace, branch)) {
          add.push("--force");
        }

        from = tip ? "branch" : "base";
      } else {
        add.push("--no-checkout");
      }

      if (check && (await realpath(this.root)) !== this.root) {
        throw new Error("The worktree root changed. Check the workspace path.");
      }

      if ((await filterVersion(repository)) !== filter) {
        throw new Error("Git filters changed. Check the worktree again.");
      }

      if (await entryAt(workspace)) {
        throw new Error(
          "The worktree path is back in use. Check the checkout and retry.",
        );
      }

      check?.();
      if (from === "branch") await git(repository, [...add, workspace, branch]);
      else await git(repository, [...add, "-b", branch, workspace, commit]);

      return from;
    });

    // Git checks out a restored worktree itself. The task already records that
    // folder, so a retry after a crash between two steps would use it empty.
    if (from) return from;

    // Other tasks don't wait for this checkout. It runs as `git worktree add`
    // runs it, with variables that keep it from resetting another checkout.
    try {
      await git(
        workspace,
        ["reset", "--hard", "--no-recurse-submodules"],
        undefined,
        { GIT_DIR: join(workspace, ".git"), GIT_WORK_TREE: workspace },
      );
    } catch (error) {
      const created = { ...t, workspace, branch };

      await this.discardUnfinished(created, commit).catch((failure) =>
        logError("worktree.cleanup_failed", failure, { task_id: t.id }),
      );

      throw error;
    }

    t.base_commit = commit;
    t.workspace = workspace;
    t.branch = branch;

    return undefined;
  }

  /** Removes a new worktree whose checkout failed, but keeps one that can't be verified or has new commits. */
  private async discardUnfinished(t: Task, commit: string) {
    const { branchTip: tip, version } = await this.deletion(t);
    if (tip !== commit) throw new Error("The new worktree changed.");
    await this.discard(t, version);
  }

  /** Only report a removal when cleanup actually removes a clean worktree. */
  async removeCleanWorktree(task: Task) {
    return this.exclusive(task.repository, async () => {
      const { worktree, retained } = await workspaceDeletion(task, this.root);

      if (retained?.worktree) {
        throw new Error("Cannot verify the archived worktree for removal.");
      }

      if (!worktree) return false;

      const dirty = await git(worktree, [
        "status",
        "--porcelain",
        "--untracked-files=normal",
        "--ignore-submodules=none",
      ]);

      if (dirty) return false;

      // Git checks again if a file changed after the status read.
      await git(task.repository, ["worktree", "remove", worktree]);

      return true;
    });
  }

  /** Removes the task's worktree, including uncommitted files, and its branch. */
  async discard(t: Task, expectedVersion?: string, projectRemoval = false) {
    // Only a task with its own worktree records a branch.
    if (!t.branch) return;

    await this.exclusive(t.repository, async () => {
      const resources = await this.deletion(t, projectRemoval);

      if (expectedVersion && expectedVersion !== resources.version) {
        throw new Error(
          "Worktree or branch changed. Review the deletion details again.",
        );
      }

      if (resources.worktree) {
        const force =
          !projectRemoval || (expectedVersion && resources.changedFiles);

        await git(t.repository, [
          "worktree",
          "remove",
          ...(force ? ["--force"] : []),
          resources.worktree,
        ]);
      }

      if (resources.branch) {
        const tip = await branchTip(t.repository, resources.branch);

        if (tip && tip !== resources.branchTip) {
          throw new Error(
            "The branch changed during cleanup. Review the deletion details again.",
          );
        }

        if (tip) {
          await git(t.repository, [
            "branch",
            "-D",
            "--end-of-options",
            resources.branch,
          ]);
        }
      }
    });
  }

  /** Bind project removal to the edits in each verified managed worktree. */
  async deletion(t: Task, projectRemoval = false) {
    const resources = await workspaceDeletion(t, this.root);

    const changes =
      projectRemoval && resources.worktree
        ? await worktreeChanges(resources.worktree, resources.version)
        : undefined;

    return {
      ...resources,
      changedFiles: changes?.changedFiles,
      untrackedFiles: changes?.untrackedFiles,
      version: changes?.version ?? resources.version,
    };
  }
}
