import fs from "node:fs";

type Read = (fd: number, buffer: NodeJS.ArrayBufferView) => number;

/** Simulate the first read. A transient size change can escape the final stat. */
export function firstReads(path: string) {
  const short: Read = (fd, buffer) => fs.readSync(fd, buffer, { length: 1 });

  const edit: Read = (fd, buffer) => {
    fs.utimesSync(path, 0, 0);

    return fs.readSync(fd, buffer);
  };

  return [
    ["short read", short, true],
    ["early EOF", () => 0, false],
    ["growth", (_, buffer) => buffer.byteLength, false],
    ["edit", edit, false],
  ] satisfies [name: string, read: Read, accepted: boolean][];
}
