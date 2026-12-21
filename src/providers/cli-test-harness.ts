import { mkdir, symlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** Native protocol fixture for discovery, task start and turn execution. */
export const codexAppServer = fileURLToPath(
  new URL("../../tests/support/codex-app-server.mjs", import.meta.url),
);

/** Create a CLI stub. Upgrade checks only inspect the installation. */
export async function writeExecutable(path: string, script = "exit 1") {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `#!/bin/sh\n${script}\n`, { mode: 0o755 });

  return path;
}

/** Link a launcher to its installed executable. */
export async function linkExecutable(path: string, target: string) {
  await mkdir(dirname(path), { recursive: true });
  await symlink(target, path);

  return path;
}
