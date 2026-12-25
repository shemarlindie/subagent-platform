import { readFileSync } from "node:fs";

export const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

/**
 * Each host's plugin in `plugins/<host>`: its manifest there, main's
 * marketplace that lists it, and how a local marketplace points at its own
 * folder. `excludes` are the dist files only the other host needs.
 *
 * The marketplaces share one name, which is the plugin ID's suffix
 * (subagent-platform@shemarlindie) and part of Codex's PLUGIN_DATA path, so it
 * must never change.
 */
export const hosts = {
  codex: {
    manifest: "plugin.json",
    marketplace: ".agents/plugins/marketplace.json",
    category: "Coding",
    localSource: { source: "local", path: "./" },
    excludes: /^(mod|claude-code-stdio)\./,
  },
  "claude-code": {
    manifest: ".claude-plugin/plugin.json",
    marketplace: ".claude-plugin/marketplace.json",
    category: "development",
    localSource: "./",
    excludes: /^stdio\./,
  },
};

/** The plugin's own name, which is its ID in the host apart from the npm package name. */
export const pluginName = (host) =>
  readJson(`plugins/${host}/${hosts[host].manifest}`).name;
