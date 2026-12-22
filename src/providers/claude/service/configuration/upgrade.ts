import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import {
  homebrewCask,
  npmUpgrade,
  pinnedLauncher,
  runAfterTurns,
  updateCommand,
  upgradeInfo,
  windowsUpgrade,
} from "../../../../core/service/features/providers/about.ts";
import type { ProviderUpgradeInfo } from "../../../../core/shared/about/types.ts";
import { locateClaudeCli, type ClaudeCliEnvironment } from "./executable.ts";
import { linuxPackageUpgrade } from "./linux-package.ts";

/** Offer a command only when it updates the worker's own installation. */
export function claudeUpgradeInfo(
  selected: string | undefined,
  environment: ClaudeCliEnvironment = {
    env: process.env,
    platform: process.platform,
  },
  home = homedir(),
): Promise<ProviderUpgradeInfo> {
  return upgradeInfo(
    selected,
    async () => {
      const located = await locateClaudeCli(environment);

      return "path" in located ? located : undefined;
    },
    async (path, launcher) => {
      const npm = await npmUpgrade(
        path,
        launcher,
        "claude",
        "@anthropic-ai/claude-code",
        environment.platform,
        runAfterTurns +
          " For the stable channel, replace @latest with @stable.",
      );

      if (npm) return npm;

      const windows = environment.platform === "win32";

      const native = join(
        home,
        ".local/bin",
        windows ? "claude.exe" : "claude",
      );

      const versions = join(home, ".local/share/claude/versions");

      // Windows replaces the executable in place. Unix links to a version.
      const installed = windows
        ? path === native
        : dirname(path) === versions &&
          /^\d+\.\d+\.\d+$/.test(path.slice(versions.length + 1));

      if (installed) {
        if (resolve(launcher) !== native) {
          return { installation: "Native installer", note: pinnedLauncher };
        }

        return {
          installation: "Native installer",
          command: updateCommand(native, environment.platform),
          note:
            runAfterTurns +
            " Claude's updater follows its configured release channel and policy.",
        };
      }

      if (windows) return windowsUpgrade(path, "Anthropic.ClaudeCode");

      if (environment.platform === "linux") {
        const linux = await linuxPackageUpgrade(path, environment.env);
        if (linux) return linux;
      }

      return homebrewCask(path, launcher, "claude", {
        "claude-code": "Homebrew (stable)",
        "claude-code@latest": "Homebrew (latest)",
      });
    },
  );
}
