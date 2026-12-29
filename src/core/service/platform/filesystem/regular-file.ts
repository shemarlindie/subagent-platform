import { constants, type BigIntStats } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";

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

/**
 * Read a small UTF-8 file from its checked directory entry. An unsuitable
 * or changed file returns undefined. Filesystem errors reach the caller.
 */
export async function readRegularFile(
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
    const bytes = Buffer.alloc(size + 1);
    let offset = 0;

    while (offset <= size) {
      const { bytesRead } = await file.read({
        buffer: bytes,
        offset,
        length: bytes.length - offset,
      });

      if (!bytesRead) break;
      offset += bytesRead;
    }

    if (offset === size && (await matches())) {
      return bytes.toString("utf8", 0, size);
    }

    return undefined;
  } finally {
    await file.close();
  }
}
