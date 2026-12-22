import { dirname } from "node:path";

import { expect, test, vi } from "vitest";

import { deniedFileAccess, writesStaging } from "./file-access.ts";

const { realpath } = vi.hoisted(() => ({
  // Stands in for a share whose `link` folder leads to its `data` folder.
  realpath: vi.fn(async (path: string) =>
    path.toLowerCase().replace("\\share\\link", "\\share\\data"),
  ),
}));

vi.mock("node:fs/promises", async (original) => ({
  ...(await original<typeof import("node:fs/promises")>()),
  realpath,
}));

test.runIf(process.platform === "win32")(
  "a data folder on a network share keeps its file guard, and other hosts are never contacted",
  async () => {
    vi.stubEnv("SUBAGENT_PLATFORM_DATA", "\\\\server\\share\\link");
    const token = "\\\\server\\share\\data\\admin-token";
    const task = dirname(token) + "\\tasks\\task";
    const staging = task + "\\visuals\\staging";

    const readOnly = {
      attachments: task + "\\attachments",
      publishedVisuals: task + "\\visuals\\published",
    };

    const denied = (tool: string, path: string) =>
      deniedFileAccess(token, readOnly, tool, { path }, "C:\\project");

    for (const [tool, path] of [
      ["Read", "//SERVER/share/Data/admin-token"],
      ["Read", "\\\\server\\share\\link\\admin-token"],
      ["Read", "\\\\?\\UNC\\server\\share\\data\\admin-token"],
      ["Grep", "\\\\server\\share"],
      ["Grep", "//?/UNC/server/share"],
      ["Write", readOnly.attachments + "\\note.txt"],
    ] as const) {
      expect(await denied(tool, path), path).toBeDefined();
    }

    const staged = (path: string) =>
      writesStaging(staging, "Write", { path }, "C:\\project");

    expect(await staged(staging + "\\chart.svg")).toBe(true);
    realpath.mockClear();
    const other = "\\\\other\\share\\chart.svg";
    expect(await denied("Read", other)).toBeUndefined();
    expect(await staged(other)).toBe(false);
    expect(realpath).not.toHaveBeenCalled();
  },
);
