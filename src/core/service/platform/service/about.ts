import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

import type {
  AboutInfo,
  ExtensionBuildInfo,
} from "../../../shared/about/types.ts";
import { toWindowsPath } from "../../../shared/filesystem/wsl-paths.ts";
import { approvedFolder } from "../../features/projects/projects.ts";
import type { Control } from "../../features/tasks/runtime/control.ts";
import { windowsProgram, wslPaths } from "../wsl/windows-host.ts";
import { collectBuildInfo } from "./build-info.ts";
import { dataDirectory } from "./environment.ts";
import { serviceIdentity } from "./identity.ts";
import { installRoot, packagePath } from "./runtime.ts";

declare const __EXTENSION_BUILD_INFO__: ExtensionBuildInfo;

// Bundles capture their identity at build time. Source runs capture it at startup.
const build =
  typeof __EXTENSION_BUILD_INFO__ === "undefined"
    ? collectBuildInfo(installRoot)
    : __EXTENSION_BUILD_INFO__;

/** Checks each provider as the owner's tasks in `repository` would find it, when given. */
export async function aboutInfo(
  c: Control,
  owner: string,
  refresh = false,
  repository?: string,
): Promise<AboutInfo> {
  const folder = await approvedFolder(c, repository);

  const providers = await Promise.all(
    [...c.providers.values()].flatMap((provider) =>
      provider.about
        ? [
            provider
              .about(refresh, folder, c.settings.shared(owner))
              .then((info) => [provider.id, info] as const),
          ]
        : [],
    ),
  );

  const wsl = wslPaths();

  return {
    build,
    installation: existsSync(packagePath("src", "main.ts"))
      ? "checkout"
      : "package",
    runtime: {
      node: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      launcher: serviceIdentity().launcher,
      data_directory: toWindowsPath(wsl, dataDirectory()),
      wsl_distro: wsl?.distro,
    },
    providers: Object.fromEntries(providers),
  };
}

const FILE_MANAGERS: Partial<Record<string, string>> = {
  darwin: "open",
  win32: "explorer.exe",
};

/** Opens the data directory in the service host's file manager. */
export async function openDataDirectory() {
  const wsl = wslPaths();

  const command = wsl
    ? windowsProgram("../explorer.exe")
    : (FILE_MANAGERS[process.platform] ?? "xdg-open");

  const child = spawn(command, [toWindowsPath(wsl, dataDirectory())], {
    detached: true,
    stdio: "ignore",
  });

  // Wait only until the process starts, so a missing command fails visibly
  // without tying the request or the service to the file manager's lifetime.
  try {
    await new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    });
  } catch (error) {
    throw new Error(`Couldn't run ${command} to open the data directory.`, {
      cause: error,
    });
  }

  child.unref();

  return {};
}
