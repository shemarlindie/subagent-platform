import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { wslExecutableEnv } from "../service/service-process.ts";
import { chooseRuntime, wsl2Distros } from "./runtime-choice.ts";
import { windowsDataEnv } from "./windows-folders.ts";

test("only version 2 distros are listed, whatever Windows' language", () => {
  const list = [
    "  NAME              STATE           VERSION",
    "* Ubuntu            Running         2",
    "  Old Debian        Stopped         1",
    "  My Distro 24.04   Wird ausgeführt 2",
    "",
  ].join("\r\n");

  expect(wsl2Distros(list)).toEqual(["Ubuntu", "My Distro 24.04"]);
});

test("a service in WSL changes the choice in the Windows data directory", async (t) => {
  const windowsData = await testDirectory(t, "runtime-choice-");
  const file = join(windowsData, "runtime.json");
  vi.stubEnv(windowsDataEnv, windowsData);
  vi.stubEnv("SUBAGENT_PLATFORM_DATA", await testDirectory(t, "linux-"));
  vi.stubEnv(wslExecutableEnv, "/mnt/c/Windows/System32/wsl.exe");
  vi.stubEnv("WSL_DISTRO_NAME", "Ubuntu");

  await expect(chooseRuntime("Debian")).rejects.toThrow("not an installed");
  expect(existsSync(file)).toBe(false);

  await chooseRuntime("Ubuntu");
  expect(readFileSync(file, "utf8")).toBe('{"distro":"Ubuntu"}');

  await chooseRuntime(null);
  expect(existsSync(file)).toBe(false);
});
