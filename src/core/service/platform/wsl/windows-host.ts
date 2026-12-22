import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { ActiveRuntime } from "../../../shared/about/types.ts";
import {
  toWindowsPath,
  type WslPaths,
} from "../../../shared/filesystem/wsl-paths.ts";
import { wslExecutableEnv } from "../service/service-process.ts";
import { parseDriveMounts } from "./drive-mounts.ts";

/** How this distro and Windows see each other's files. Undefined outside WSL. */
export function wslPaths(): WslPaths | undefined {
  if (!process.env[wslExecutableEnv]) return undefined;

  return {
    distro: process.env.WSL_DISTRO_NAME ?? "",
    drives: parseDriveMounts(readFileSync("/proc/mounts", "utf8")),
  };
}

/** Where the service runs, on a Windows PC only. */
export function activeRuntime(): ActiveRuntime | undefined {
  const wsl = wslPaths();
  if (wsl) return { distro: wsl.distro };

  return process.platform === "win32" ? { distro: null } : undefined;
}

/** A path as the user's host opens it, which is a Windows path in WSL. */
export const hostPath = (path: string) => toWindowsPath(wslPaths(), path);

/**
 * The Linux path of a program that comes with Windows, relative to System32.
 * The service's `PATH` leaves Windows folders out.
 */
export const windowsProgram = (path: string) =>
  join(dirname(process.env[wslExecutableEnv] ?? ""), path);
