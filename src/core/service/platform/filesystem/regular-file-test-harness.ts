import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import {
  appendFile,
  open,
  truncate,
  utimes,
  writeFile,
} from "node:fs/promises";

import { vi } from "vitest";

/** Edit after a real short read. The suite spies on node:fs/promises. */
export async function checkChangedReads(
  path: string,
  content: string,
  rejected: () => Promise<void>,
) {
  for (const edit of [
    () => appendFile(path, " "),
    () => truncate(path, Buffer.byteLength(content) - 1),
    () => utimes(path, 0, 0),
  ]) {
    await writeFile(path, content);
    const file = await fs.open(path, "r");
    const read = file.read.bind(file);

    vi.spyOn(file, "read").mockImplementationOnce(async (options) => {
      const part = await read({ ...options, length: 1 });
      await edit();

      return part;
    });

    vi.mocked(open).mockResolvedValueOnce(file);

    try {
      await rejected();
      assert.equal(file.fd, -1);
    } finally {
      await file.close();
    }
  }
}
