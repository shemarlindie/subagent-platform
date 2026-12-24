import { stat } from "node:fs/promises";
import { dirname } from "node:path";

import { adminTokenPath } from "../service/token.ts";
import { wslPaths } from "./windows-host.ts";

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
 * Whether a path is in the native service's data directory, contains it or is
 * another name for its admin token. Always false outside WSL.
 */
export async function overlapsWindowsData(path: string) {
  const data = process.env[windowsDataEnv];

  return (
    data !== undefined &&
    ((await isOrIsInside(data, path)) ||
      (await isOrIsInside(path, adminTokenPath(data))))
  );
}

/**
 * Why a folder on Windows can't be a plain project of a service in WSL, the
 * same way native Windows refuses it. Undefined when it can, or outside WSL.
 */
export async function windowsFolderProblem(folder: string) {
  const home = process.env[windowsHomeEnv];
  const wsl = wslPaths();
  if (!home || !wsl) return undefined;

  for (const path of [home, ...wsl.drives.map((drive) => drive.path)]) {
    if (await isOrIsInside(folder, path)) return "too-broad";
  }

  return (await overlapsWindowsData(folder)) ? "own-data" : undefined;
}

/** The native service's token when this service runs in WSL, which can read it. */
export function windowsAdminToken() {
  const data = process.env[windowsDataEnv];

  return data ? adminTokenPath(data) : undefined;
}
