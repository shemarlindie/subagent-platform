// Assemble a standalone plugin and local marketplace for each host.
// Run after `npm run build`:
//   node scripts/assemble-release.mjs [--host codex] [--out release]
// Writes <out>/<host> for every folder in plugins/, or only for --host.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { hosts, readJson } from "./host-plugins.mjs";

const { values } = parseArgs({
  options: {
    host: { type: "string" },
    out: { type: "string", default: "release" },
  },
});

for (const entry of [
  "dist/main.js",
  "dist/start-service.js",
  "dist/stdio.js",
  "dist/mod.js",
  "dist/claude-code-stdio.js",
  "dist/app.html",
]) {
  if (!existsSync(entry)) {
    throw new Error(`${entry} is missing; run npm run build first`);
  }
}

/** Writes JSON the way npm and the hosts format it. */
function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** What every package ships beside its plugin folder. */
const shared = [
  "dist",
  "migrations",
  "assets",
  "skills",
  "README.md",
  "LICENSE",
];

// npm leaves these out of packages, and so does the release.
const junk = /^(\.DS_Store|\._.*|.*\.orig|\..*\.swp)$/;

const copy = {
  recursive: true,
  filter: (path) => !junk.test(basename(path)),
};

// Checked before anything is deleted, since <out>/<host> is removed first.
if (values.host !== undefined && !Object.hasOwn(hosts, values.host)) {
  throw new Error(
    `Unknown host "${values.host}". Expected one of: ${Object.keys(hosts).join(", ")}`,
  );
}

// The root package.json is the version source and holds the shared metadata.
const rootManifest = readJson("package.json");

for (const host of values.host ? [values.host] : Object.keys(hosts)) {
  const { manifest: pluginManifest, category, ...plugin } = hosts[host];
  const source = join("plugins", host);
  const out = resolve(values.out, host);

  // The plugin folder's package.json names and describes the package.
  const { name, description, keywords } = readJson(
    join(source, "package.json"),
  );

  // --out can point at the checkout's plugins or another unrelated folder.
  if (
    existsSync(out) &&
    readdirSync(out).length &&
    (!existsSync(join(out, plugin.marketplace)) ||
      readJson(join(out, "package.json")).name !== name)
  ) {
    throw new Error(
      `Refusing to replace ${out}. Choose an empty directory or a previous build of ${name}.`,
    );
  }

  rmSync(out, { recursive: true, force: true });
  cpSync(source, out, copy);

  for (const path of shared) {
    cpSync(path, join(out, path), {
      ...copy,
      filter: (file) =>
        copy.filter(file) && !plugin.excludes.test(basename(file)),
    });
  }

  const manifest = { ...rootManifest, name, description, keywords };

  // Nothing installs dependencies or runs scripts from the release. The
  // manifest only marks the package root and carries its metadata.
  const slim = Object.fromEntries(
    [
      "name",
      "version",
      "description",
      "keywords",
      "license",
      "author",
      "homepage",
      "repository",
      "bugs",
      "type",
      "engines",
    ]
      .filter((key) => key in manifest)
      .map((key) => [key, manifest[key]]),
  );

  writeJson(join(out, "package.json"), slim);

  // The plugin takes its version from the root manifest too.
  const versioned = {
    ...readJson(join(source, pluginManifest)),
    version: manifest.version,
  };

  writeJson(join(out, pluginManifest), versioned);

  // Reusing main's marketplace keeps the plugin's ID and data.
  const marketplace = {
    ...readJson(plugin.marketplace),
    plugins: [{ name: versioned.name, source: plugin.localSource, category }],
  };

  writeJson(join(out, plugin.marketplace), marketplace);

  console.log(
    `Release ${manifest.version} in ${out}; install as ${versioned.name}@${marketplace.name}`,
  );
}
