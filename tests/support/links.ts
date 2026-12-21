import { symlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

/** Directory junctions work without Windows developer mode. */
export const directoryLink = process.platform === "win32" ? "junction" : "dir";

/** Exercise a real file symlink where allowed, otherwise reach the file through a linked directory. */
export async function linkedFile(target: string, alias: string) {
  try {
    await symlink(target, alias, "file");

    return alias;
  } catch (error) {
    if (
      process.platform !== "win32" ||
      (error as NodeJS.ErrnoException).code !== "EPERM"
    ) {
      throw error;
    }

    await symlink(dirname(target), alias, "junction");

    return join(alias, basename(target));
  }
}
