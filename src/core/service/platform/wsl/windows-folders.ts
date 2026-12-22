import { readFile, stat } from "node:fs/promises";
import { dirname } from "node:path";

import { adminTokenPath } from "../service/token.ts";
import { parseDriveMounts } from "./drive-mounts.ts";

/** The Windows profile folder and native data directory, as Linux paths. */
export const windowsHomeEnv = "SUBAGENT_PLATFORM_WINDOWS_HOME";
export const windowsDataEnv = "SUBAGENT_PLATFORM_WINDOWS_DATA";

/**
 * Identifies a file whatever its spelling. Windows drives ignore case and have
 * short names such as `PROGRA~1`, which a real path in Linux keeps as written.
 */
async function identity(path: string) {
  try {
    const { dev, ino } = await stat(path, { bigint: true });

    return `${dev}:${ino}`;
  } catch {
    return undefined;
  }
}

/** Whether a path is a Windows folder or something in it, compared by identity. */
async function isOrIsInside(folder: string, path: string) {
  const target = await identity(folder);
  if (!target) return false;

  for (let current = path; ; current = dirname(current)) {
    if ((await identity(current)) === target) return true;
    if (dirname(current) === current) return false;
  }
}

/**
 * Why a folder on Windows can't be a plain project of a service in WSL, the
 * same way native Windows refuses it. Undefined when it can, or outside WSL.
 */
export async function windowsFolderProblem(folder: string) {
  const home = process.env[windowsHomeEnv];
  const data = process.env[windowsDataEnv];
  if (!home || !data) return undefined;

  const drives = parseDriveMounts(await readFile("/proc/mounts", "utf8"));

  for (const path of [home, ...drives.map((drive) => drive.path)]) {
    if (await isOrIsInside(folder, path)) return "too-broad";
  }

  return (await isOrIsInside(folder, data)) ||
    (await isOrIsInside(data, folder))
    ? "own-data"
    : undefined;
}

/** The native service's token when this service runs in WSL, which can read it. */
export function windowsAdminToken() {
  const data = process.env[windowsDataEnv];

  return data ? adminTokenPath(data) : undefined;
}

/** Whether a file tool's target reaches the native token, or a search covers it. */
export async function reachesWindowsToken(target: string, search: boolean) {
  const token = windowsAdminToken();
  if (!token) return false;

  return search
    ? isOrIsInside(target, token)
    : (await identity(token)) !== undefined &&
        (await identity(token)) === (await identity(target));
}
