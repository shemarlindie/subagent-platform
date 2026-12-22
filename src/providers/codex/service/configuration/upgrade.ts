import { readlink } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import {
  homebrewCask,
  npmUpgrade,
  runAfterTurns,
  updateCommand,
  upgradeInfo,
  windowsUpgrade,
} from "../../../../core/service/features/providers/about.ts";
import type { ProviderUpgradeInfo } from "../../../../core/shared/about/types.ts";
import { locateCodex } from "./executable.ts";

/** Offer a command only when it updates the worker's own installation. */
export function codexUpgradeInfo(
  selected: string | undefined,
  env = process.env,
  platform = process.platform,
): Promise<ProviderUpgradeInfo> {
  return upgradeInfo(
    selected,
    () => locateCodex(env, platform),
    async (path, launcher) => {
      const npm = await npmUpgrade(
        path,
        launcher,
        "codex",
        "@openai/codex",
        platform,
      );

      if (npm) return npm;

      const windows = platform === "win32";
      const home = (windows ? env.USERPROFILE : env.HOME) || homedir();

      const bin = windows
        ? env.LOCALAPPDATA &&
          join(env.LOCALAPPDATA, "Programs/OpenAI/Codex/bin")
        : join(home, ".local/bin");

      const exe = windows ? "codex.exe" : "codex";

      // The installer links the bin directory on Windows and the executable on Unix.
      if (
        bin &&
        launcher === join(bin, exe) &&
        (!env.CODEX_INSTALL_DIR || env.CODEX_INSTALL_DIR === bin)
      ) {
        const target = await readlink(
          windows ? dirname(launcher) : launcher,
        ).catch(() => undefined);

        const current = join(
          env.CODEX_HOME || join(home, ".codex"),
          "packages/standalone/current/bin",
        );

        if (target === (windows ? current : join(current, exe))) {
          return {
            installation: "Standalone installer",
            command: updateCommand(launcher, platform),
            note:
              runAfterTurns +
              " The installer may update PATH and restart the Codex background server.",
          };
        }
      }

      if (windows) return windowsUpgrade(path, "OpenAI.Codex");

      return homebrewCask(path, launcher, "codex", { codex: "Homebrew" });
    },
  );
}
