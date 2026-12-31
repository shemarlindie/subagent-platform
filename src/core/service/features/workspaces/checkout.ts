import { realpath, stat } from "node:fs/promises";
import { dirname, join, normalize, resolve } from "node:path";

import { isMissingPathError } from "../../platform/filesystem/entry-at.ts";
import { git, gitPointer, gitWorkTreeRoot } from "./git.ts";

/** Only a missing path qualifies for cleanup. Permission and Git errors don't. */
export async function missingCheckout(repository: string) {
  try {
    await stat(repository);

    return false;
  } catch (error) {
    return isMissingPathError(error);
  }
}

/** Git lists the main worktree first, including the bare root of a bare repository. */
export async function gitWorktrees(repository: string) {
  const listing = await git(
    repository,
    ["worktree", "list", "--porcelain", "-z"],
    5000,
  );

  const prefix = "branch refs/heads/";

  return listing.split("\0\0").flatMap((entry) => {
    const [line, ...fields] = entry.split("\0");
    if (!line?.startsWith("worktree ")) return [];

    return [
      {
        path: normalize(line.slice("worktree ".length)),
        hasCommit: fields.some(
          (field) => field.startsWith("HEAD ") && !/^HEAD 0+$/.test(field),
        ),
        branch: fields
          .find((field) => field.startsWith(prefix))
          ?.slice(prefix.length),
      },
    ];
  });
}

/** A Git worktree add or removal changes this directory before the panel cache expires. */
export async function worktreesChangedAt(main: string) {
  return (await stat(join(main, ".git", "worktrees")).catch(() => undefined))
    ?.mtimeMs;
}

/** A submodule or separate Git directory can keep worktree metadata outside .git. */
export async function commonDirectory(repository: string) {
  const common = (
    await git(repository, ["rev-parse", "--git-common-dir"])
  ).trim();

  return realpath(resolve(repository, common));
}

/**
 * The common directory of a checkout's own repository. Undefined when Git would
 * find another one through a redirect or an enclosing checkout, or none at all.
 */
export async function ownCommonDirectory(repository: string) {
  const own =
    !(await missingCheckout(repository)) &&
    (await realpath(repository)) === repository &&
    (await gitWorkTreeRoot(repository)) === repository;

  return own ? commonDirectory(repository) : undefined;
}

/** Only an approved main checkout can pass its access to a linked checkout. */
export async function worktreeMain(repository: string, approved: string[]) {
  const common = await verifiedCommonDirectory(
    repository,
    approved.map((root) => join(root, ".git")),
  );

  return common && dirname(common);
}

/**
 * Match both directions before running Git in a candidate folder. A stale
 * listing can survive a move or a .git file copied from a sibling worktree.
 */
export async function verifiedCommonDirectory(
  repository: string,
  commonDirs: string[],
) {
  const file = join(repository, ".git");
  const pointer = await gitPointer(file);
  if (!pointer?.startsWith("gitdir: ")) return;

  const admin = await realpath(
    resolve(repository, pointer.slice("gitdir: ".length)),
  );

  const directory = commonDirs.find(
    (dir) => dirname(admin) === join(dir, "worktrees"),
  );

  if (!directory) return;

  const back = await gitPointer(join(admin, "gitdir"));
  const common = await gitPointer(join(admin, "commondir"));

  if (
    back &&
    common &&
    resolve(admin, back) === file &&
    resolve(admin, common) === directory
  ) {
    return directory;
  }

  return undefined;
}

/** Verify the canonical main from its own side. Ignore stale or redirected entries. */
export async function listedWorktrees(main: string) {
  if ((await realpath(main)) !== main) return [];
  const [first, ...linked] = await gitWorktrees(main);

  return first?.path === main ? linked : [];
}

export type LinkedCheckout = { project?: string; checkout_branch?: string };

/** Display identity only. A failed probe returns no fields. */
export async function linkedCheckout(
  repository: string,
): Promise<LinkedCheckout> {
  return readLinkedCheckout(repository).catch(() => ({}));
}

/** Propagate probe failures when a display read can keep the previous identity. */
export async function readLinkedCheckout(
  repository: string,
): Promise<LinkedCheckout> {
  // Linked checkouts use a .git file. Avoid a Git process for ordinary roots.
  const metadata = await stat(join(repository, ".git")).catch(
    (error: NodeJS.ErrnoException) => {
      // A registered folder can acquire Git through its parent.
      if (error.code !== "ENOENT") throw error;
    },
  );

  if (!metadata?.isFile()) return {};
  const entries = await gitWorktrees(repository);
  const first = entries[0];
  if (!first) return {};
  const project = await realpath(first.path);
  if (project === repository) return {};

  // Git may have recorded a checkout through a symlink.
  let current = entries.find((entry) => entry.path === repository);

  if (!current) {
    for (const entry of entries) {
      if ((await realpath(entry.path).catch(() => undefined)) === repository) {
        current = entry;
        break;
      }
    }
  }

  if (current) {
    return {
      project,
      ...(current.branch && { checkout_branch: current.branch }),
    };
  }

  return {};
}
