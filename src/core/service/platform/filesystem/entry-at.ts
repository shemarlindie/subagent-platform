import { lstat } from "node:fs/promises";

/** A missing entry or a path whose parent is no longer a directory. */
export function isMissingPathError(error: unknown) {
  const { code } = error as NodeJS.ErrnoException;

  return code === "ENOENT" || code === "ENOTDIR";
}

/** Read the directory entry itself, including a dangling symlink. */
export async function entryAt(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
