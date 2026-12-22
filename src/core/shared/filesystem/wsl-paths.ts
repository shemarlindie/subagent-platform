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

/**
 * A distro's path as Windows programs open it, or `path` itself outside WSL
 * and for a relative path.
 */
export function toWindowsPath(paths: WslPaths | undefined, path: string) {
  if (!paths || !path.startsWith("/")) return path;

  const mount = paths.drives.find((drive) =>
    `${path}/`.startsWith(`${drive.path}/`),
  );

  // A drive's root needs its slash, since `C:` alone is a relative path.
  const windows = mount
    ? mount.drive + (path.slice(mount.path.length) || "/")
    : `//wsl.localhost/${paths.distro}${path}`;

  return windows.replaceAll("/", "\\");
}
