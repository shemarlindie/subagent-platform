import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { ActiveRuntime } from "../../../shared/about/types.ts";
import type { WslPaths } from "../../../shared/filesystem/wsl-paths.ts";
import { wslExecutableEnv } from "../service/service-process.ts";
import { parseDriveMounts } from "./drive-mounts.ts";

/** The distro this runs in for apps on Windows. Undefined outside WSL. */
export const wslDistro = () =>
  process.env[wslExecutableEnv]
    ? (process.env.WSL_DISTRO_NAME ?? "")
    : undefined;

/** How this distro and Windows see each other's files. Undefined outside WSL. */
export function wslPaths(): WslPaths | undefined {
  const distro = wslDistro();
  if (distro === undefined) return undefined;

  return {
    distro,
    drives: parseDriveMounts(readFileSync("/proc/mounts", "utf8")),
  };
}

/** Where the service runs, on a Windows PC only. */
export function activeRuntime(): ActiveRuntime | undefined {
  const distro = wslDistro() ?? null;

  return distro !== null || process.platform === "win32"
    ? { distro }
    : undefined;
}

/**
 * The Linux path of a program that comes with Windows, relative to System32.
 * The service's `PATH` leaves Windows folders out.
 */
export const windowsProgram = (path: string) =>
  join(dirname(process.env[wslExecutableEnv] ?? ""), path);
