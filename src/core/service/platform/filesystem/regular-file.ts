import { constants, type BigIntStats } from "node:fs";
import { lstat, open, realpath, type FileHandle } from "node:fs/promises";

/**
 * Where supported, refuses a final-component symlink and doesn't wait on a
 * FIFO. Windows has neither flag, which `|` reads as 0.
 */
export const OPEN_FLAGS =
  constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** Check identity and detectable edits. Timestamps alone can miss in-place writes. */
export function sameFile(expected: BigIntStats, current: BigIntStats) {
  return (
    current.isFile() &&
    current.dev === expected.dev &&
    current.ino === expected.ino &&
    current.size === expected.size &&
    current.mtimeNs === expected.mtimeNs &&
    current.ctimeNs === expected.ctimeNs
  );
}

/** Fill a bounded buffer across short reads, stopping at EOF. */
export async function readUpTo(file: FileHandle, length: number, start = 0) {
  const buffer = Buffer.alloc(length);
  let offset = 0;

  while (offset < length) {
    const { bytesRead } = await file.read({
      buffer,
      offset,
      position: start + offset,
    });

    if (!bytesRead) break;
    offset += bytesRead;
  }

  return buffer.subarray(0, offset);
}

/** Read a checked file as UTF-8. */
export async function readRegularFile(
  ...args: Parameters<typeof readRegularBytes>
) {
  return (await readRegularBytes(...args))?.toString("utf8");
}

/** Return undefined for an unsuitable or changed file. Filesystem errors reach the caller. */
export async function readRegularBytes(
  path: string,
  entry: BigIntStats,
  limit: number,
  policy: "canonical" | "allow-parent-links",
) {
  const validPath = async () =>
    policy === "allow-parent-links" || (await realpath(path)) === path;

  if (!entry.isFile() || entry.size > limit || !(await validPath())) return;

  const file = await open(path, OPEN_FLAGS);

  try {
    const matches = async () =>
      (await validPath()) &&
      sameFile(entry, await file.stat({ bigint: true })) &&
      sameFile(entry, await lstat(path, { bigint: true }));

    if (!(await matches())) return;

    const size = Number(entry.size);
    const bytes = await readUpTo(file, size + 1);
    if (bytes.length !== size || !(await matches())) return;

    return bytes;
  } finally {
    await file.close();
  }
}
