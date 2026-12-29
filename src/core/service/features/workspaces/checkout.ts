import { lstatSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { dirname, join, normalize, resolve } from "node:path";

import { git, gitPointer } from "./git.ts";

/** Only a missing path qualifies for cleanup. Permission and Git errors don't. */
export async function missingCheckout(repository: string) {
  try {
    await stat(repository);

    return false;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;

    return code === "ENOENT" || code === "ENOTDIR";
  }
}

/** Git lists the main worktree first, including the bare root of a bare repository. */
export async function gitWorktrees(repository: string) {
  const listing = await git(
    repository,
    ["worktree", "list", "--porcelain", "-z"],
    undefined,
    undefined,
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
  return (await verifiedLink(repository, commonDirs))?.directory;
}

async function verifiedLink(repository: string, commonDirs: string[]) {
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
    return { directory, admin };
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

/** Display identity only. A failed probe leaves a task under its own folder. */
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

/** Verify a link even when the checkout has its own platform registration. */
export async function approvalTarget(repository: string, roots: string[]) {
  const file = join(repository, ".git");

  const stamp = (path: string) => {
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });

    if (!stat || (path === file && !stat.isFile())) return;

    return [
      stat.dev,
      stat.ino,
      stat.isDirectory() ? stat.birthtimeNs : stat.ctimeNs,
    ].join("/");
  };

  const before = stamp(file);
  if (!before) return;
  const directories = roots.map((root) => join(root, ".git"));
  const link = await verifiedLink(repository, directories);
  if (!link) return;
  const { admin, directory } = link;
  const project = dirname(directory);

  const paths = [
    file,
    join(admin, "gitdir"),
    join(admin, "commondir"),
    directory,
  ];

  const stamps = paths.map(stamp);
  stamps[0] = before;

  if (
    !(await listedWorktrees(project)).some(
      (entry) => entry.path === repository,
    ) ||
    (await verifiedLink(repository, [directory]))?.admin !== admin
  ) {
    throw new Error("The worktree link changed. Retry the request.");
  }

  return {
    main: project,
    check: () => {
      if (paths.some((path, i) => stamp(path) !== stamps[i])) {
        throw new Error("The checkout changed. Review the project again.");
      }
    },
  };
}
