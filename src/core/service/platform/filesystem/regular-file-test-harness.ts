import assert from "node:assert/strict";
import {
  appendFile,
  open,
  truncate,
  utimes,
  writeFile,
} from "node:fs/promises";

import { vi } from "vitest";

/** Use the suite’s open spy to force a short first read with and without an edit. */
export async function checkShortReads(
  path: string,
  content: string,
  check: (changed: boolean) => Promise<void>,
) {
  for (const edit of [
    undefined,
    () => appendFile(path, " "),
    () => truncate(path, Buffer.byteLength(content) - 1),
    () => utimes(path, 0, 0),
  ]) {
    await writeFile(path, content);
    const file = await open(path, "r");
    const read = file.read.bind(file);

    vi.spyOn(file, "read").mockImplementationOnce(async (options) => {
      const part = await read({ ...options, length: 1 });
      await edit?.();

      return part;
    });

    vi.mocked(open).mockResolvedValueOnce(file);

    try {
      await check(!!edit);
      assert.equal(file.fd, -1);
    } finally {
      await file.close();
    }
  }
}
