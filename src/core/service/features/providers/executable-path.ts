import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, win32 } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

export async function isFile(path: string, mode = constants.F_OK) {
  try {
    if (mode !== constants.F_OK) await access(path, mode);

    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/** Resolve the first executable on an absolute PATH entry, keeping the launcher's original spelling. */
export async function executableOnPath(
  name: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  windowsNpmBinary: (modules: string) => string | Promise<string | undefined>,
) {
  const windows = platform === "win32";

  const variable = windows
    ? Object.keys(env).find((key) => key.toUpperCase() === "PATH")
    : "PATH";

  const directories = variable && env[variable];

  async function resolve(directory: string) {
    const binary = join(directory, windows ? name + ".exe" : name);

    if (await isFile(binary, windows ? constants.F_OK : constants.X_OK)) {
      return { binary, launcher: binary };
    }

    if (!windows) return undefined;

    // npm's Windows shims point to a package. Run its binary without a shell.
    for (const suffix of [".cmd", ".ps1", ""]) {
      const launcher = join(directory, name + suffix);
      if (!(await isFile(launcher))) continue;
      const target = await windowsNpmBinary(join(directory, "node_modules"));

      return target && (await isFile(target))
        ? { binary: target, launcher }
        : undefined;
    }

    return undefined;
  }

  for (const directory of (directories ?? "").split(windows ? ";" : ":")) {
    if (!(windows ? win32.isAbsolute(directory) : isAbsolute(directory))) {
      continue;
    }

    const found = await resolve(directory);
    if (!found) continue;

    try {
      return { path: await realpath(found.binary), launcher: found.launcher };
    } catch {
      // The candidate may have disappeared between the permission and identity checks.
    }
  }

  return undefined;
}

/** The resolved file and its revision, including replacements at the same path. */
export async function fileIdentity(path: string) {
  const file = await stat(path, { bigint: true });

  return [path, file.dev, file.ino, file.size, file.ctimeNs].join("\0");
}

/** Read the installed CLI version directly, with bounded time and output. */
export async function versionOutput(
  path: string,
  timeout: number,
  env?: NodeJS.ProcessEnv,
) {
  const { stdout } = await execute(path, ["--version"], {
    env,
    timeout,
    maxBuffer: 4096,
    windowsHide: true,
  });

  return stdout;
}
