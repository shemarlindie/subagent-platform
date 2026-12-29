import { lstat, realpath } from "node:fs/promises";
import { join, parse, resolve, sep } from "node:path";

import type { PathSymlink } from "../../../shared/filesystem/path-contract.ts";
import { isMissingPathError } from "./entry-at.ts";

/** Identifies links in the original path, including parents of missing files. */
export async function pathSymlinks(path: string): Promise<PathSymlink[]> {
  const absolute = resolve(path);
  const root = parse(absolute).root;
  const links: PathSymlink[] = [];
  let current = root;

  for (const part of absolute.slice(root.length).split(sep)) {
    current = join(current, part);

    try {
      if ((await lstat(current)).isSymbolicLink()) {
        links.push({ path: current, target: await realpath(current) });
      }
    } catch (error) {
      // Only resolved links can lead to resources in the deletion preview.
      if (isMissingPathError(error)) break;
      throw error;
    }
  }

  return links;
}
