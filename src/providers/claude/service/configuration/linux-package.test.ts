import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { writeExecutable } from "../../../cli-test-harness.ts";
import { linuxPackageUpgrade } from "./linux-package.ts";

/** Package records as Debian 12, Fedora and Alpine write them. */
const records = {
  apt: (root: string, pkg: string) =>
    write(
      join(root, `var/lib/dpkg/info/${pkg}.list`),
      "/usr\n/usr/bin\n/usr/bin/claude\n",
    ),
  apk: (root: string, pkg: string) =>
    write(
      join(root, "lib/apk/db/installed"),
      `C:Q1\nP:busybox\nF:bin\nR:busybox\n\nC:Q1\nP:${pkg}\nF:usr\nF:usr/bin\nR:claude\na:0:0:755\nF:usr/share\n\n`,
    ),
  dnf: async (root: string, pkg: string) => {
    await writeExecutable(join(root, "usr/bin/dnf"));
    const path = join(root, "var/lib/rpm/rpmdb.sqlite");
    await write(path, "");
    const database = new DatabaseSync(path);

    database.exec(
      `CREATE TABLE Name (key TEXT, hnum INTEGER, idx INTEGER);
      CREATE TABLE Basenames (key TEXT, hnum INTEGER, idx INTEGER);
      CREATE TABLE Dirnames (key TEXT, hnum INTEGER, idx INTEGER);
      INSERT INTO Name VALUES ('${pkg}', 153, 0);
      INSERT INTO Basenames VALUES ('claude', 153, 0);
      INSERT INTO Dirnames VALUES ('/usr/bin/', 153, 0);`,
    );

    database.close();
  },
};

async function write(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

test.skipIf(process.platform === "win32")(
  "Linux packages offer an upgrade only for the executable they alone own",
  async (t) => {
    const parent = await testDirectory(t, "claude-linux-package-");

    const commands = {
      apt: "sudo apt update && sudo apt install --only-upgrade claude-code",
      dnf: "sudo dnf upgrade --refresh claude-code",
      apk: "apk update && apk upgrade claude-code",
    };

    for (const manager of ["apt", "dnf", "apk"] as const) {
      const root = join(parent, manager);
      const binary = await writeExecutable(join(root, "usr/bin/claude"));
      const upgrade = (path = binary) => linuxPackageUpgrade(path, root);

      await records[manager](root, "another-package");
      expect(await upgrade()).toBeUndefined();
      await rm(join(root, "var"), { recursive: true, force: true });

      await records[manager](root, "claude-code");
      expect((await upgrade())?.command).toBe(commands[manager]);

      const copy = join(root, "usr/local/bin/claude");
      await cp(binary, copy);
      expect(await upgrade(copy)).toBeUndefined();

      await records[manager === "apt" ? "apk" : "apt"](root, "claude-code");
      expect(await upgrade()).toBeUndefined();
    }
  },
);
