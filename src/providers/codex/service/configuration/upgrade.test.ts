import { realpath } from "node:fs/promises";
import { dirname, join } from "node:path";

import { expect, test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { linkExecutable, writeExecutable } from "../../../cli-test-harness.ts";
import { codexUpgradeInfo } from "./upgrade.ts";

const info = (selected: string, ...path: string[]) =>
  codexUpgradeInfo(selected, { PATH: path.join(":") }, "darwin");

test.skipIf(process.platform === "win32")(
  "Homebrew commands target the worker's prefix",
  async (t) => {
    const root = await realpath(await testDirectory(t, "codex-upgrade-"));
    const prefix = join(root, "brew's prefix");

    const binary = await writeExecutable(
      join(prefix, "Caskroom/codex/0.172.0/bin/codex"),
    );

    await linkExecutable(join(prefix, "bin/codex"), binary);
    await writeExecutable(join(prefix, "bin/brew"));

    // Another prefix's brew comes first on PATH.
    const other = join(root, "other");
    await writeExecutable(join(other, "bin/brew"));

    const ready = await info(binary, join(other, "bin"), join(prefix, "bin"));

    expect(ready.command).toBe(
      `'${root}/brew'\\''s prefix/bin/brew' upgrade --cask codex`,
    );

    // The worker no longer runs this executable.
    expect((await info(binary, root)).command).toBeUndefined();
  },
);

test.skipIf(process.platform === "win32")(
  "npm commands target a global prefix and never a project package",
  async (t) => {
    const root = await realpath(await testDirectory(t, "codex-upgrade-"));
    const global = join(root, "global");

    const launcher = await writeExecutable(
      join(global, "lib/node_modules/@openai/codex/bin/codex.js"),
    );

    await linkExecutable(join(global, "bin/codex"), launcher);

    expect((await info(launcher, join(global, "bin"))).command).toBe(
      `npm install --global --prefix '${global}' @openai/codex@latest`,
    );

    // A project named lib has the global layout, but its launcher is local.
    const project = await writeExecutable(
      join(root, "lib/node_modules/@openai/codex/bin/codex.js"),
    );

    const bin = join(root, "lib/node_modules/.bin");
    await linkExecutable(join(bin, "codex"), project);

    const local = await info(project, bin);
    expect(local).toMatchObject({ installation: "Node package" });
    expect(local.command).toBeUndefined();
  },
);

test.runIf(process.platform === "win32")(
  "WinGet guidance follows the selected codex package",
  async (t) => {
    const root = await realpath(await testDirectory(t, "codex-winget-"));

    const binary = await writeExecutable(
      join(root, "WinGet", "Packages", "OpenAI.Codex_fixture", "codex.exe"),
    );

    const env = { PATH: dirname(binary) };
    const lookup = (selected: string) => codexUpgradeInfo(selected, env);

    expect((await lookup(binary)).command).toBe(
      "winget upgrade --id OpenAI.Codex --exact",
    );

    expect((await lookup(join(root, "codex.exe"))).command).toBeUndefined();
  },
);

test.runIf(process.platform === "win32")(
  "Windows identifies npm without guessing a global upgrade command",
  async (t) => {
    const prefix = await realpath(await testDirectory(t, "codex-npm-"));
    const pkg = join(prefix, "node_modules/@openai/codex");
    await writeExecutable(join(prefix, "codex.cmd"));
    await writeExecutable(join(pkg, "bin/codex.js"));
    const cpu = process.arch === "x64" ? "x86_64" : "aarch64";

    const binary = await writeExecutable(
      join(pkg, "vendor", cpu + "-pc-windows-msvc/bin/codex.exe"),
    );

    const info = await codexUpgradeInfo(binary, { PATH: prefix });

    expect(info.installation).toBe("Node package");
    expect(info.command).toBeUndefined();
  },
);
