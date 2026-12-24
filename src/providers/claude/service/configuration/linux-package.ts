import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { runAfterTurns } from "../../../../core/service/features/providers/about.ts";
import { executableOnPath } from "../../../../core/service/features/providers/executable-path.ts";
import { workerEnvironment } from "../../../../core/service/platform/service/environment.ts";
import type { ProviderUpgradeInfo } from "../../../../core/shared/about/types.ts";

const execute = promisify(execFile);

const packagePath = "/usr/bin/claude";

/** Each query prints the name of the package that owns the executable. */
const packageManagers = [
  {
    manager: "apt",
    query: ["dpkg", "-S", packagePath],
    // `apt upgrade claude-code` would also upgrade every other package.
    command: "sudo apt update && sudo apt install --only-upgrade claude-code",
  },
  {
    manager: "dnf",
    query: ["rpm", "-qf", "--queryformat", "%{NAME}", packagePath],
    command: "sudo dnf upgrade --refresh claude-code",
  },
  {
    manager: "apk",
    query: ["apk", "info", "-q", "--who-owns", packagePath],
    command: "apk update && apk upgrade claude-code",
    note: " Run it as root.",
  },
] as const;

/**
 * Upgrade guidance when Anthropic's apt, dnf or apk package owns `selected`.
 * Packages replace the executable in place, so any launcher that reaches it
 * follows.
 */
export async function linuxPackageUpgrade(
  selected: string,
  env: NodeJS.ProcessEnv,
): Promise<ProviderUpgradeInfo | undefined> {
  if (selected !== packagePath) return undefined;

  const owned = await Promise.all(
    packageManagers.map(({ manager, query }) => owns(manager, query, env)),
  );

  const owner = packageManagers.find((_, index) => owned[index]);
  if (!owner) return undefined;

  return {
    installation: `${owner.manager} package`,
    command: owner.command,
    note: `${runAfterTurns}${"note" in owner ? owner.note : ""} Your package repository sets the release channel.`,
  };
}

async function owns(
  manager: string,
  [file, ...args]: readonly [string, ...string[]],
  env: NodeJS.ProcessEnv,
) {
  const locate = (name: string) =>
    executableOnPath(name, env, "linux", () => "");

  // openSUSE also uses rpm, but has its own package manager.
  const [installed, query] = await Promise.all([locate(manager), locate(file)]);
  if (!installed || !query) return false;

  try {
    const { stdout } = await execute(query.launcher, args, {
      env: workerEnvironment(env),
      timeout: 5_000,
    });

    // dpkg adds the path after the name, as in `claude-code: /usr/bin/claude`.
    return stdout.trim().split(":")[0] === "claude-code";
  } catch {
    // Queries fail when no package owns the file.
    return false;
  }
}
