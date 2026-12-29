import { constants, type BigIntStats } from "node:fs";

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
