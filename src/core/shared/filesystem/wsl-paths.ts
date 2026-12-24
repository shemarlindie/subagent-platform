/** A Windows drive mounted in the distro, such as `C:` at `/mnt/c`. */
export type DriveMount = { drive: string; path: string };

/** Where a WSL distro and Windows see each other's files. */
export type WslPaths = { distro: string; drives: DriveMount[] };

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
