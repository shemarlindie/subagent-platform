import { realpathSync } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { untrustedNetworkPath, within } from "../workspaces/workspace.ts";

function missing(error: unknown) {
  const { code } = error as NodeJS.ErrnoException;

  return code === "ENOENT" || code === "ENOTDIR";
}

/**
 * Resolve missing targets through their nearest existing parent, including
 * deleted files. The native call returns stored letter case on
 * case-insensitive file systems, so `.GIT` resolves to `.git`.
 */
function canonical(path: string): string {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if (!missing(error)) throw error;
    const parent = dirname(path);
    if (parent === path) throw error;

    return join(canonical(parent), basename(path));
  }
}

/** Resolve both names against the same checkout, excluding Git metadata. */
function workspacePath(workspace: string, path: string) {
  const root = realpathSync.native(workspace);
  const requested = resolve(workspace, path);
  if (untrustedNetworkPath(requested, [workspace, root])) return undefined;
  const absolute = canonical(requested);
  if (!within(root, absolute)) return undefined;
  const rel = relative(root, absolute);
  if (!rel || rel.split(/[\\/]/).includes(".git")) return undefined;

  return { absolute, relative: rel.split(sep).join("/") };
}

/** A canonical workspace-relative name, including for a deleted file. */
export const changePath = (workspace: string, path: string) =>
  workspacePath(workspace, path)?.relative;

/**
 * A regular file the host can open. The worker can still change the file
 * between this check and the host opening it.
 */
export async function workspaceFilePath(workspace: string, path: string) {
  const file = workspacePath(workspace, path);

  if (!file) {
    throw new Error(
      `${path} is outside the task workspace or in Git metadata.`,
    );
  }

  const { absolute, relative } = file;

  const info = await stat(absolute).catch((error: unknown) => {
    if (missing(error)) throw new Error(`${relative} doesn't exist.`);
    throw error;
  });

  if (!info.isFile()) throw new Error(`${relative} isn't a file.`);

  return absolute;
}
