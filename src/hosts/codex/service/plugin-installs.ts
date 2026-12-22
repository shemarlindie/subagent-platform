import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { z } from "zod";

import { logError } from "../../../core/service/platform/logging/logger.ts";
import { workerEnvironment } from "../../../core/service/platform/service/environment.ts";
import {
  windowsProgram,
  wslPaths,
} from "../../../core/service/platform/wsl/windows-host.ts";
import type { PluginInstallCheck } from "../../../core/shared/panel/plugin-installs.ts";
import { locateCodex } from "../../../providers/codex/service/configuration/executable.ts";
import { parentPlugins } from "../../../providers/codex/service/configuration/integrations.ts";

const execute = promisify(execFile);

const marketplace = "shemarlindie";

const pluginList = z.object({
  installed: z.array(z.object({ pluginId: z.string() })),
});

/** Reads `codex plugin list --json` output. Only installed entries count, enabled or not. */
function pluginInstalls(output: unknown): PluginInstallCheck {
  const installed = new Set(
    pluginList.parse(output).installed.map((entry) => entry.pluginId),
  );

  return {
    duplicate: parentPlugins.every((name) =>
      installed.has(`${name}@${marketplace}`),
    ),
  };
}

/** The host's Codex CLI is on Windows, not the service's PATH, when it runs in WSL. */
async function pluginListCommand() {
  const args = ["plugin", "list", "--marketplace", marketplace, "--json"];

  if (wslPaths()) {
    return {
      path: windowsProgram("cmd.exe"),
      args: ["/d", "/c", "codex", ...args],
      // cmd.exe looks in its own folder first and can't start in a Linux one.
      cwd: windowsProgram("."),
    };
  }

  const found = await locateCodex(process.env, process.platform);

  return found && { path: found.path, args, cwd: undefined };
}

/**
 * Asks the host's Codex CLI, in its Codex home, whether both plugin IDs are
 * installed. Finds no duplicate when the check can't run.
 */
export async function checkPluginInstalls(): Promise<PluginInstallCheck> {
  try {
    const command = await pluginListCommand();
    if (!command) return { duplicate: false };

    const { stdout } = await execute(command.path, command.args, {
      cwd: command.cwd,
      env: workerEnvironment(process.env),
      timeout: 10_000,
      windowsHide: true,
    });

    return pluginInstalls(JSON.parse(stdout));
  } catch (error) {
    logError("host.plugin_check_failed", error);

    return { duplicate: false };
  }
}
