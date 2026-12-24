// Install/update this checkout's plugin in a host, or uninstall it:
//   npm run dev:plugin -- install|update|uninstall [--host codex|claude-code] [--stop-service]
import { spawnSync } from "node:child_process";
import { readFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { locateClaudeCli } from "../src/providers/claude/service/configuration/executable.ts";
import { locateCodex } from "../src/providers/codex/service/configuration/executable.ts";
import { offerDrain } from "./dev-plugin-service.mjs";

const usage =
  "Usage: npm run dev:plugin -- install|update|uninstall [--host codex|claude-code] [--stop-service]";

let parsed;

try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      host: { type: "string", default: "codex" },
      "stop-service": { type: "boolean", default: false },
    },
  });
} catch {
  console.error(usage);
  process.exit(1);
}

const {
  positionals: [operation, ...extra],
  values: { host, "stop-service": stopRequested },
} = parsed;

if (
  !["install", "update", "uninstall"].includes(operation) ||
  extra.length ||
  !["codex", "claude-code"].includes(host)
) {
  console.error(usage);
  process.exit(1);
}

const marketplace = JSON.parse(
  readFileSync(".agents/plugins/marketplace.json", "utf8"),
).name;

const release = resolve("release", host);

// Under npm, its own script runs through this Node, as in prepare-release.mjs.
const npmCli = process.env.npm_execpath;
const npm = npmCli?.endsWith(".js") ? [process.execPath, npmCli] : ["npm"];

function run(command, args) {
  const { status, error } = spawnSync(command, args, { stdio: "inherit" });

  if (error) throw error;
  if (status !== 0) process.exit(status ?? 1);
}

/** Runs a removal. Only the error `absent` recognizes, for nothing to remove, is harmless. */
function remove(command, args, absent) {
  const { status, error, stderr } = spawnSync(command, args, {
    stdio: ["inherit", "inherit", "pipe"],
    encoding: "utf8",
  });

  if (error) throw error;

  if (status !== 0 && !(status === 1 && absent(stderr))) {
    process.stderr.write(stderr);
    process.exit(status ?? 1);
  }
}

/**
 * Exits if Windows would stop Codex from replacing the plugin. Codex runs the
 * proxy from the plugin's cache folder, which locks it. Renaming the folder to
 * its own name fails while it is locked and otherwise changes nothing.
 */
function requireUnlocked(folder) {
  try {
    renameSync(folder, folder);
  } catch (error) {
    if (error.code === "ENOENT") return;
    if (!["EBUSY", "EPERM"].includes(error.code)) throw error;

    console.error(
      `${folder} is in use. Quit Codex in the system tray and any terminals, then try again.`,
    );

    process.exit(1);
  }
}

/** Each host's CLI steps and messages. */
const hosts = {
  async codex() {
    const { name } = JSON.parse(
      readFileSync("plugins/codex/plugin.json", "utf8"),
    );

    const plugin = `${name}@${marketplace}`;

    const codex =
      process.env.CODEX_BIN ||
      (await locateCodex(process.env, process.platform))?.path;

    if (!codex) {
      throw new Error(
        "Codex was not found on PATH. Set CODEX_BIN to its executable.",
      );
    }

    requireUnlocked(
      join(
        process.env.CODEX_HOME || join(homedir(), ".codex"),
        "plugins/cache",
        marketplace,
        name,
      ),
    );

    return {
      plugin,
      // Don't list first: Codex's list command fails when a local source is missing.
      uninstall() {
        run(codex, ["plugin", "remove", plugin]);

        // Codex can print warnings before the error, such as for a CODEX_HOME
        // under /tmp on Linux.
        remove(
          codex,
          ["plugin", "marketplace", "remove", marketplace],
          (stderr) =>
            stderr.trim().split("\n").at(-1) ===
            `Error: marketplace \`${marketplace}\` is not configured or installed`,
        );
      },
      install() {
        run(codex, ["plugin", "marketplace", "add", release]);
        run(codex, ["plugin", "add", plugin]);
      },
      uninstalled: `To return to the published plugin:
  codex plugin marketplace add shemarlindie/subagent-platform
  codex plugin add ${plugin}`,
      installed:
        "Reopen the panel and restart Codex for the new proxy and skills.",
    };
  },
  async "claude-code"() {
    const { name } = JSON.parse(
      readFileSync("plugins/claude-code/.claude-plugin/plugin.json", "utf8"),
    );

    const plugin = `${name}@${marketplace}`;
    const located = await locateClaudeCli(process);
    if ("problem" in located) throw new Error(located.message);
    const claude = located.path;

    return {
      plugin,
      uninstall() {
        remove(claude, ["plugin", "uninstall", plugin], (stderr) =>
          stderr.includes(`Plugin "${plugin}" not found in installed plugins`),
        );

        remove(
          claude,
          ["plugin", "marketplace", "remove", marketplace],
          (stderr) => stderr.includes(`Marketplace '${marketplace}' not found`),
        );
      },
      install() {
        run(claude, ["plugin", "marketplace", "add", release]);
        run(claude, ["plugin", "install", plugin]);
      },
      uninstalled: `To return to the published plugin:
  claude plugin marketplace add shemarlindie/subagent-platform
  claude plugin install ${plugin}`,
      installed:
        "Restart your Claude Code sessions, then enter /delegated-work.",
    };
  },
};

const target = await hosts[host]();
const removing = operation === "uninstall";

// Build before removing anything, so a failed build preserves the installation.
if (!removing) {
  run(npm[0], [...npm.slice(1), "run", "build"]);
  run(process.execPath, ["scripts/assemble-release.mjs", "--host", host]);
}

// Reset the source too, allowing a switch from the published marketplace.
target.uninstall();

if (removing) {
  console.log(
    `Uninstalled ${target.plugin}. Task data is kept.\n${target.uninstalled}`,
  );
} else {
  target.install();

  console.log(`Installed ${target.plugin} from release/${host}.
${target.installed}
Same-version backend changes need the running service to stop first.`);
}

if (
  !(await offerDrain(
    removing
      ? "Also stop the running service?"
      : "Restart the running service for the new build?",
    stopRequested,
  ))
) {
  console.error(
    `${target.plugin} is ${removing ? "uninstalled" : "installed"}, but the service wasn't drained.`,
  );

  process.exit(1);
}
