import assert from "node:assert/strict";
import fs from "node:fs";
import { open } from "node:fs/promises";

import { onTestFinished, vi } from "vitest";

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

/** Override one read on the next handle opened by a suite that spies on fs/promises. */
export async function mockFirstRead(path: string, read: Read) {
  const file = await open(path, "r");
  onTestFinished(() => file.close());

  vi.spyOn(file, "read").mockImplementationOnce(async (options) => {
    const buffer = options?.buffer;
    assert.ok(buffer);

    return { buffer, bytesRead: read(file.fd, buffer) };
  });

  vi.mocked(open).mockResolvedValueOnce(file);

  return file;
}
