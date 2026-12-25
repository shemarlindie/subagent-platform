// Install/update this checkout's plugin in a host, or uninstall it:
//   npm run dev:plugin -- install|update|uninstall [--host codex|claude-code] [--stop-service]
import { spawnSync } from "node:child_process";
import { renameSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { locateClaudeCli } from "../src/providers/claude/service/configuration/executable.ts";
import { locateCodex } from "../src/providers/codex/service/configuration/executable.ts";
import { offerDrain } from "./dev-plugin-service.mjs";
import { hosts, pluginName, readJson } from "./host-plugins.mjs";
import { npmCommand } from "./npm-command.ts";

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
  !Object.hasOwn(hosts, host)
) {
  console.error(usage);
  process.exit(1);
}

const { name: marketplace } = readJson(hosts[host].marketplace);
const name = pluginName(host);
const plugin = `${name}@${marketplace}`;
const release = resolve("release", host);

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

/**
 * Each host's CLI, how to remove the plugin and its marketplace, and the verb
 * that installs a plugin.
 */
const clis = {
  async codex() {
    const cli =
      process.env.CODEX_BIN ||
      (await locateCodex(process.env, process.platform))?.path;

    if (!cli) {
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
      cli,
      command: "codex",
      add: "add",
      // Don't list first: Codex's list command fails when a local source is missing.
      uninstall() {
        run(cli, ["plugin", "remove", plugin]);

        // Codex can print warnings before the error, such as for a CODEX_HOME
        // under /tmp on Linux.
        remove(
          cli,
          ["plugin", "marketplace", "remove", marketplace],
          (stderr) =>
            stderr.trim().split("\n").at(-1) ===
            `Error: marketplace \`${marketplace}\` is not configured or installed`,
        );
      },
      installed:
        "Reopen the panel and restart Codex for the new proxy and skills.",
    };
  },
  async "claude-code"() {
    const located = await locateClaudeCli(process);
    if ("problem" in located) throw new Error(located.message);
    const cli = located.path;

    return {
      cli,
      command: "claude",
      add: "install",
      uninstall() {
        remove(cli, ["plugin", "uninstall", plugin], (stderr) =>
          stderr.includes(`Plugin "${plugin}" not found in installed plugins`),
        );

        remove(
          cli,
          ["plugin", "marketplace", "remove", marketplace],
          (stderr) => stderr.includes(`Marketplace '${marketplace}' not found`),
        );
      },
      installed:
        "Restart your Claude Code sessions, then enter /delegated-work.",
    };
  },
};

const { cli, command, add, uninstall, installed } = await clis[host]();
const removing = operation === "uninstall";

// Build before removing anything, so a failed build preserves the installation.
if (!removing) {
  run(...npmCommand(["run", "build"]));
  run(process.execPath, ["scripts/assemble-release.mjs", "--host", host]);
}

// Reset the source too, allowing a switch from the published marketplace.
uninstall();

if (removing) {
  console.log(`Uninstalled ${plugin}. Task data is kept.
To return to the published plugin:
  ${command} plugin marketplace add shemarlindie/subagent-platform
  ${command} plugin ${add} ${plugin}`);
} else {
  run(cli, ["plugin", "marketplace", "add", release]);
  run(cli, ["plugin", add, plugin]);

  console.log(`Installed ${plugin} from release/${host}.
${installed}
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
    `${plugin} is ${removing ? "uninstalled" : "installed"}, but the service wasn't drained.`,
  );

  process.exit(1);
}
