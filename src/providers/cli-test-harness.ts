import { mkdir, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { windowsCommand } from "../../tests/support/windows-command.ts";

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

/** Put the protocol fixture on PATH, including its --version entrypoint. */
export async function installCodex(root: string) {
  if (process.platform !== "win32") {
    return symlink(codexAppServer, join(root, "codex"));
  }

  await windowsCommand(
    join(root, "codex.exe"),
    `
    var start = new ProcessStartInfo(${JSON.stringify(process.execPath)}) {
      UseShellExecute = false,
      Arguments = ${JSON.stringify('"' + codexAppServer + '" ')} + string.Join(" ", args)
    };
    using (var child = Process.Start(start)) {
      child.WaitForExit();
      Environment.ExitCode = child.ExitCode;
    }`,
  );
}

/** A launcher that returns the given Claude version response. */
export async function fakeClaude(
  path: string,
  output = "2.1.352 (Claude Code)",
) {
  return process.platform === "win32"
    ? windowsCommand(
        path + ".exe",
        `Console.WriteLine(${JSON.stringify(output)});`,
      )
    : writeExecutable(path, `echo '${output}'`);
}
