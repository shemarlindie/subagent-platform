import { posix } from "node:path";

import type { DriveMount } from "../../../shared/filesystem/wsl-paths.ts";

/** Reads the mounted Windows drives from `/proc/mounts`. */
export function parseDriveMounts(mounts: string): DriveMount[] {
  return mounts.split("\n").flatMap((line) => {
    const [source = "", path = ""] = line
      .split(" ")
      // The kernel writes spaces and backslashes as octal escapes.
      .map((field) =>
        field.replace(/\\([0-7]{3})/g, (_, octal: string) =>
          String.fromCharCode(Number.parseInt(octal, 8)),
        ),
      );

    const drive = source.match(/^([A-Z]:)\\?$/i)?.[1];

    return drive ? [{ drive: drive.toUpperCase(), path }] : [];
  });
}

/** A `PATH` without Windows folders, so a Windows CLI can't run as a Linux worker. */
export function withoutWindowsFolders(path: string, drives: DriveMount[]) {
  return path
    .split(posix.delimiter)
    .filter(
      (folder) =>
        !drives.some((drive) => `${folder}/`.startsWith(`${drive.path}/`)),
    )
    .join(posix.delimiter);
}
