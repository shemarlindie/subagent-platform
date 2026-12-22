/** A Windows drive mounted in the distro, such as `C:` at `/mnt/c`. */
export type DriveMount = { drive: string; path: string };

/** Where a WSL distro and Windows see each other's files. */
export type WslPaths = { distro: string; drives: DriveMount[] };

/**
 * A Windows path as the distro sees it. Linux and relative paths are returned
 * unchanged. Throws for a Windows location the distro can't reach.
 */
export function toLinuxPath({ distro, drives }: WslPaths, path: string) {
  const windows = path
    // Verbatim forms, as in `\\?\C:\folder` and `\\?\UNC\server\share`.
    .replace(/^\\\\[?.]\\UNC\\/i, "\\\\")
    .replace(/^\\\\[?.]\\(?=[a-z]:)/i, "")
    .replaceAll("\\", "/");

  const drive = windows.match(/^([a-z]:)(\/.*)?$/i);

  if (drive) {
    const mount = drives.find(
      (candidate) => candidate.drive === drive[1]?.toUpperCase(),
    );

    if (mount) return `${mount.path}${drive[2] ?? ""}`;
  } else if (path.startsWith("\\\\")) {
    const [, host = "", share = "", rest = "/"] =
      windows.match(/^\/\/([^/]+)\/([^/]+)(\/.*)?$/) ?? [];

    if (
      ["wsl.localhost", "wsl$"].includes(host.toLowerCase()) &&
      share.toLowerCase() === distro.toLowerCase()
    ) {
      return rest;
    }
  } else {
    return path;
  }

  throw new Error(`${path} can't be reached from the WSL distro ${distro}.`);
}
