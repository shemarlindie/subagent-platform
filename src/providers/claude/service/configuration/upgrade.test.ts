import { realpath, rm, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";

import { expect, test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { directoryLink } from "../../../../../tests/support/links.ts";
import { linkExecutable, writeExecutable } from "../../../cli-test-harness.ts";
import { claudePathVariable } from "./executable.ts";
import { claudeUpgradeInfo } from "./upgrade.ts";

const environment = (launcher: string, override = false) => ({
  platform: process.platform,
  env: override
    ? { [claudePathVariable]: launcher }
    : { PATH: dirname(launcher) },
});

test.skipIf(process.platform === "win32")(
  "Homebrew targets the matching prefix and cask, including latest and quoted paths",
  async (t) => {
    const root = await realpath(await testDirectory(t, "claude-upgrade-"));

    for (const cask of ["claude-code", "claude-code@latest"]) {
      const prefix = join(root, "brew's prefix", cask);

      const binary = await writeExecutable(
        join(prefix, "Caskroom", cask, "2.1.319", "claude"),
      );

      const launcher = await linkExecutable(
        join(prefix, "bin", "claude"),
        binary,
      );

      const manager = await writeExecutable(join(prefix, "bin", "brew"));

      const info = await claudeUpgradeInfo(binary, environment(launcher));

      expect(info.command).toBe(
        `'${root}/brew'\\''s prefix/${cask}/bin/brew' upgrade --cask ${cask}`,
      );

      // Both casks share the same launcher and manager checks.
      if (cask === "claude-code") continue;

      expect(
        (await claudeUpgradeInfo(binary, environment(binary, true))).command,
      ).toBeUndefined();

      await rm(manager);

      expect(
        (await claudeUpgradeInfo(binary, environment(launcher))).command,
      ).toBeUndefined();
    }
  },
);

test.skipIf(process.platform === "win32")(
  "native updates use the standard launcher and refuse version-pinned overrides",
  async (t) => {
    const root = await realpath(await testDirectory(t, "claude-upgrade-"));

    const binary = await writeExecutable(
      join(root, ".local", "share", "claude", "versions", "2.1.319"),
    );

    const launcher = await linkExecutable(
      join(root, ".local", "bin", "claude"),
      binary,
    );

    const info = await claudeUpgradeInfo(binary, environment(launcher), root);
    expect(info.command).toBe(`'${launcher}' update`);

    expect(
      (await claudeUpgradeInfo(binary, environment(binary, true), root))
        .command,
    ).toBeUndefined();
  },
);

test.runIf(process.platform === "win32")(
  "Windows offers WinGet only for the selected Claude package",
  async (t) => {
    const root = await realpath(await testDirectory(t, "claude-upgrade-"));

    const binary = await writeExecutable(
      join(root, "WinGet/Packages/Anthropic.ClaudeCode_fixture/claude.exe"),
    );

    const pinned = await writeExecutable(join(root, "2.1.319/claude.exe"));
    const fromPath = environment(binary);

    expect((await claudeUpgradeInfo(binary, fromPath)).command).toBe(
      "winget upgrade --id Anthropic.ClaudeCode --exact",
    );

    expect((await claudeUpgradeInfo(pinned, fromPath)).command).toBeUndefined();

    const info = await claudeUpgradeInfo(pinned, environment(pinned, true));
    expect(info.installation).toBe("Unidentified");
    expect(info.command).toBeUndefined();
  },
);

test.runIf(process.platform === "win32")(
  "native Claude updates invoke the standard PowerShell launcher literally",
  async (t) => {
    const root = await realpath(await testDirectory(t, "claude-upgrade-"));
    const home = join(root, "Joe's home");
    const exe = await writeExecutable(join(home, ".local/bin/claude.exe"));
    const info = await claudeUpgradeInfo(exe, environment(exe), home);

    expect(info.command).toBe(
      "& '" + exe.replace("Joe's", "Joe''s") + "' update",
    );
  },
);

test("Claude npm upgrades use the selected prefix, even through a link, and explain the stable channel", async (t) => {
  const directory = await realpath(await testDirectory(t, "claude-upgrade-"));
  const root = join(directory, "Prefix");
  const windows = process.platform === "win32";

  const pkg = join(
    root,
    windows ? "node_modules" : "lib/node_modules",
    "@anthropic-ai/claude-code",
  );

  const binary = await writeExecutable(join(pkg, "bin/claude.exe"));

  const launcher = windows
    ? await writeExecutable(join(root, "claude.cmd"))
    : await linkExecutable(join(root, "bin/claude"), binary);

  const linked = join(directory, "linked");
  await symlink(root, linked, directoryLink);

  // Windows paths can also differ in letter case.
  const prefixes = [root, linked, ...(windows ? [root.toLowerCase()] : [])];

  for (const prefix of prefixes) {
    const info = await claudeUpgradeInfo(
      binary,
      environment(launcher.replace(root, () => prefix)),
    );

    expect(info.command).toBe(
      (windows ? "npm.cmd" : "npm") +
        " install --global --prefix '" +
        prefix +
        "' @anthropic-ai/claude-code@latest",
    );

    expect(info.note).toContain("@stable");
  }

  const pinned = await claudeUpgradeInfo(binary, environment(binary, true));
  expect(pinned.command).toBeUndefined();
});
