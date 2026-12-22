import { join, relative } from "node:path";

import { expect, test } from "vitest";

import { testDirectory } from "../../../../../tests/support/helpers.ts";
import { writeExecutable } from "../../../cli-test-harness.ts";
import { linuxPackageUpgrade } from "./linux-package.ts";

/** Ownership queries and answers from Debian 12, Fedora and Alpine. */
const managers = {
  apt: {
    query: "dpkg",
    args: "-S /usr/bin/claude",
    answer: (pkg: string) => `${pkg}: /usr/bin/claude\\n`,
    command: "sudo apt update && sudo apt install --only-upgrade claude-code",
  },
  dnf: {
    query: "rpm",
    args: "-qf --queryformat %{NAME} /usr/bin/claude",
    answer: (pkg: string) => pkg,
    command: "sudo dnf upgrade --refresh claude-code",
  },
  apk: {
    query: "apk",
    args: "info -q --who-owns /usr/bin/claude",
    answer: (pkg: string) => `${pkg}\\n`,
    command: "apk update && apk upgrade claude-code",
  },
};

test.skipIf(process.platform === "win32").for(Object.entries(managers))(
  "Claude Code from the %s package offers that package's upgrade",
  async ([manager, { query, args, answer, command }], t) => {
    const PATH = await testDirectory(t, "claude-linux-package-");
    const upgrade = (path: string) => linuxPackageUpgrade(path, { PATH });

    const owner = (pkg: string) =>
      writeExecutable(
        join(PATH, query),
        `[ "$*" = "${args}" ] && printf '${answer(pkg)}'`,
      );

    await writeExecutable(join(PATH, manager));

    await owner("another-package");
    expect(await upgrade("/usr/bin/claude")).toBeUndefined();

    await owner("claude-code");
    expect((await upgrade("/usr/bin/claude"))?.command).toBe(command);
    expect(await upgrade("/usr/local/bin/claude")).toBeUndefined();
  },
);

test.skipIf(process.platform === "win32")(
  "a relative PATH entry cannot answer for the installed package manager",
  async (t) => {
    const root = await testDirectory(t, "claude-linux-package-");
    const installed = join(root, "installed");
    const other = join(root, "other");

    await writeExecutable(join(installed, "apk"), "echo another-package");
    await writeExecutable(join(other, "apk"), "echo claude-code");

    const PATH = `${relative(process.cwd(), other)}:${installed}`;

    const upgrade = await linuxPackageUpgrade("/usr/bin/claude", { PATH });
    expect(upgrade).toBeUndefined();
  },
);
