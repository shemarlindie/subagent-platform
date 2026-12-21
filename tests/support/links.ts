import { symlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { test, type TestContext } from "vitest";

/** Directory junctions work without Windows developer mode. */
export const directoryLink = process.platform === "win32" ? "junction" : "dir";

/** Allow missing symlink privileges locally on Windows. Require real links on GitHub Actions. */
async function trySymlink(
  target: string,
  alias: string,
  type: "file" | "dir" | "junction",
) {
  try {
    await symlink(target, alias, type);

    return true;
  } catch (error) {
    if (
      type === "junction" ||
      process.env.GITHUB_ACTIONS === "true" ||
      process.platform !== "win32" ||
      (error as NodeJS.ErrnoException).code !== "EPERM"
    ) {
      throw error;
    }

    return false;
  }
}

export type LinkDirectory = (target: string, alias: string) => Promise<void>;

/** Run each directory boundary check with a symlink and, on Windows, a junction. */
export function testDirectoryLinks(
  name: string,
  run: (linkDirectory: LinkDirectory, t: TestContext) => Promise<void>,
) {
  const types: ("dir" | "junction")[] =
    process.platform === "win32" ? ["dir", "junction"] : ["dir"];

  test.for(types)(name + " (%s)", async (type, t) => {
    const linkDirectory: LinkDirectory = async (target, alias) => {
      if (!(await trySymlink(target, alias, type))) {
        t.skip("Windows denied directory symlink creation");
      }
    };

    await run(linkDirectory, t);
  });
}

/** Exercise a file symlink where allowed, otherwise reach the file through a linked directory. */
export async function linkedFile(target: string, alias: string) {
  if (await trySymlink(target, alias, "file")) return alias;

  await symlink(dirname(target), alias, "junction");

  return join(alias, basename(target));
}
