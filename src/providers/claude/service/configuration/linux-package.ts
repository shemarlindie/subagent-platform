import { constants } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { runAfterTurns } from "../../../../core/service/features/providers/about.ts";
import { isFile } from "../../../../core/service/features/providers/executable-path.ts";
import type { ProviderUpgradeInfo } from "../../../../core/shared/about/types.ts";

// `apt upgrade claude-code` would also upgrade every other package.
const packageManagers = [
  {
    installation: "apt package",
    command: "sudo apt update && sudo apt install --only-upgrade claude-code",
    owns: dpkgOwns,
  },
  {
    installation: "dnf package",
    command: "sudo dnf upgrade --refresh claude-code",
    owns: rpmOwns,
  },
  {
    installation: "apk package",
    command: "apk update && apk upgrade claude-code",
    note: " Run it as root.",
    owns: apkOwns,
  },
];

/**
 * Upgrade guidance when Anthropic's apt, dnf or apk package owns `selected`.
 * Reads the package databases directly, so no package manager runs. Packages
 * replace the executable in place, so any launcher that reaches it follows.
 */
export async function linuxPackageUpgrade(
  selected: string,
  root = "/",
): Promise<ProviderUpgradeInfo | undefined> {
  if (selected !== join(root, "usr/bin/claude")) return undefined;

  const owned = await Promise.all(
    packageManagers.map(({ owns }) => owns(root).catch(() => false)),
  );

  const [owner, another] = packageManagers.filter((_, index) => owned[index]);
  if (!owner || another) return undefined;

  return {
    installation: owner.installation,
    command: owner.command,
    note: `${runAfterTurns}${owner.note ?? ""} Your package repository sets the release channel.`,
  };
}

async function dpkgOwns(root: string) {
  const files = await readFile(
    join(root, "var/lib/dpkg/info/claude-code.list"),
    "utf8",
  );

  return files.split("\n").includes("/usr/bin/claude");
}

/** Older RHEL releases use another database format and stay unidentified. */
async function rpmOwns(root: string) {
  // Other rpm distributions, such as openSUSE, have their own managers.
  if (!(await isFile(join(root, "usr/bin/dnf"), constants.X_OK))) return false;

  // Immutable access creates no lock or journal files beside the database.
  const url = pathToFileURL(join(root, "var/lib/rpm/rpmdb.sqlite"));
  url.search = "immutable=1";
  const database = new DatabaseSync(url, { readOnly: true });

  try {
    return !!database
      .prepare(
        `SELECT 1 FROM Name
        JOIN Basenames USING (hnum)
        JOIN Dirnames USING (hnum)
        WHERE Name.key = 'claude-code'
          AND Basenames.key = 'claude'
          AND Dirnames.key = '/usr/bin/'`,
      )
      .get();
  } finally {
    database.close();
  }
}

async function apkOwns(root: string) {
  const installed = await readFile(join(root, "lib/apk/db/installed"), "utf8");

  // Each record lists a directory (F:) followed by its files (R:).
  return installed
    .split("\n\n")
    .some(
      (record) =>
        /^P:claude-code$/m.test(record) &&
        /^F:usr\/bin\n(?:[^F].*\n)*R:claude$/m.test(record),
    );
}
