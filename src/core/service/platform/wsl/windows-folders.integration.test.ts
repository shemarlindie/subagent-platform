import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { deniedFileAccess } from "../../../../providers/claude/service/configuration/file-access.ts";
import { assertPlainFolderAllowed } from "../../features/projects/projects.ts";
import { wslExecutableEnv } from "../service/service-process.ts";
import { windowsDataEnv, windowsHomeEnv } from "./windows-folders.ts";

// Links stand in for the other spellings a Windows drive accepts.
test.runIf(process.platform === "linux")(
  "a service in WSL keeps the native service's folder and token protections",
  async (t) => {
    const drive = await testDirectory(t, "windows-folders-");
    const home = join(drive, "Users", "me");
    const data = join(home, ".local", "share", "subagent-platform");
    const project = join(home, "dev", "project");
    const alias = join(drive, "PROGRA~1");
    await mkdir(join(data, "tasks"), { recursive: true });
    await mkdir(project, { recursive: true });
    await writeFile(join(data, "admin-token"), "secret");
    await symlink(home, alias);
    vi.stubEnv(wslExecutableEnv, "/mnt/c/Windows/System32/wsl.exe");
    vi.stubEnv(windowsHomeEnv, home);
    vi.stubEnv(windowsDataEnv, data);
    vi.stubEnv("SUBAGENT_PLATFORM_DATA", join(drive, "linux-data"));

    for (const folder of [drive, join(drive, "Users"), home, alias]) {
      await expect(assertPlainFolderAllowed(folder), folder).rejects.toThrow(
        "too broad",
      );
    }

    for (const folder of [data, join(data, "tasks"), join(home, ".local")]) {
      await expect(assertPlainFolderAllowed(folder), folder).rejects.toThrow(
        "own data",
      );
    }

    await assertPlainFolderAllowed(project);

    const denied = (tool: string, path: string) =>
      deniedFileAccess(
        join(drive, "linux-data", "admin-token"),
        { attachments: "/none/a", publishedVisuals: "/none/p" },
        tool,
        { path },
        project,
      );

    const token = join(data, "admin-token");
    expect(await denied("Read", token)).toBeDefined();
    expect(await denied("Grep", alias)).toBeDefined();
    expect(await denied("Read", join(project, "a.ts"))).toBeUndefined();
    expect(await denied("Grep", project)).toBeUndefined();

    // The native service would accept a token that a worker wrote.
    await rm(token);
    expect(await denied("Write", token)).toBeDefined();
  },
);
