// Opens a draft release pull request from an up-to-date main.
//   npm run release:prepare [-- [--yes] [<version>]]
// The script infers the version from conventional commits and drafts missing
// release notes. Unless you pass --yes, it pauses for review before committing
// and pushing. See docs/releasing.md for publishing.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

import { format, resolveConfig } from "prettier";

import { fillPullRequestTemplate } from "./pull-request.mjs";

const run = (command, args) =>
  execFileSync(command, args, { encoding: "utf8" }).trim();

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (run("git", ["branch", "--show-current"]) !== "main") {
  fail("Run this on main");
}

run("git", ["fetch", "--quiet", "--tags", "origin", "main"]);

if (
  run("git", ["rev-parse", "HEAD"]) !== run("git", ["rev-parse", "origin/main"])
) {
  fail("main must match origin/main");
}

const changed = execFileSync("git", ["status", "--porcelain"], {
  encoding: "utf8",
})
  .split("\n")
  .filter(Boolean)
  .map((line) => line.slice(3));

const manifest = JSON.parse(readFileSync("package.json", "utf8"));

// The last release is the newest final tag. Prerelease tags don't count, since
// their pull requests close without merging. main must contain the tag, or list
// its version when a squashed release pull request left the tag off main. Otherwise
// its release pull request must have closed without merging.
const latest = run("git", ["tag", "--list", "v*", "--sort=-v:refname"])
  .split("\n")
  .find((tag) => tag && !tag.includes("-"));

const onMain =
  latest &&
  run("git", ["tag", "--merged", "HEAD", "--list", latest]) === latest;

// The release the drafted notes start from.
let since = latest;

// Reports what it found, and a fix only for a cause it confirms.
if (latest && !onMain && latest !== `v${manifest.version}`) {
  const detected = `${latest} is the newest release tag, but main doesn't contain it and lists ${manifest.version}.`;

  if (!run("git", ["ls-remote", "--tags", "origin", `refs/tags/${latest}`])) {
    fail(
      `${detected}\nThe tag is only local. Delete it with: git tag -d ${latest}`,
    );
  }

  const [state, number] = run("gh", [
    "pr",
    "list",
    "--base",
    "main",
    "--head",
    `chore/release-${latest}`,
    "--state",
    "all",
    "--limit",
    "1",
    "--json",
    "state,number",
    "--jq",
    ".[] | .state, .number",
  ]).split("\n");

  if (state === "OPEN") {
    fail(
      `${detected}\nIts release pull request #${number} is still open. Finish its release as docs/releasing.md describes, then run this again.`,
    );
  }

  if (state !== "CLOSED") {
    fail(
      `${detected}\nCheck whether its release pull request was squashed and main was then rolled back, or whether it was released from another branch.`,
    );
  }

  // A published version whose pull request closed without merging never reached
  // users, so the next version's notes also cover its commits.
  since = `v${manifest.version}`;

  console.warn(
    `${detected}\nIts release pull request #${number} was closed without merging. Drafting notes from ${since}.`,
  );
} else if (latest && !onMain) {
  console.warn(
    `main lists ${manifest.version}, but ${latest} isn't in main's history. Counting from ${latest}.`,
  );
}

/** Conventional commits on main since a release. Other commits are left out. */
const commitsSince = (tag) =>
  run("git", ["log", "--format=%B%x00", tag ? `${tag}..HEAD` : "HEAD"])
    .split("\0")
    .map((message) => message.trim())
    .filter(Boolean)
    .flatMap((message) => {
      const [, type, bang, description] =
        message.split("\n")[0].match(/^(\w+)(?:\(.+?\))?(!?): (.+)$/) ?? [];

      if (!type) return [];

      return [
        {
          type,
          description: `${description[0].toUpperCase()}${description.slice(1)}`,
          breaking: bang === "!" || /^BREAKING CHANGE:/m.test(message),
        },
      ];
    });

/** The next version after the last release, by semver from the commit types. */
function nextVersion() {
  if (!latest) fail("There's no release tag yet, so pass a version");

  const commits = commitsSince(latest);
  const [major, minor, patch] = latest.slice(1).split(".").map(Number);
  const breaking = commits.some((commit) => commit.breaking);

  // Before 1.0, a breaking change bumps the minor version.
  if (breaking && major > 0) return `${major + 1}.0.0`;

  if (breaking || commits.some((commit) => commit.type === "feat")) {
    return `${major}.${minor + 1}.0`;
  }

  return `${major}.${minor}.${patch + 1}`;
}

const args = process.argv.slice(2);
const yes = args.includes("--yes");
const [requested, ...extra] = args.filter((arg) => arg !== "--yes");
const version = requested ?? nextVersion();

if (extra.length || !/^\d+\.\d+\.\d+(-[\w.-]+)?$/.test(version)) {
  fail("Usage: npm run release:prepare [-- [--yes] [<version>]]");
}

if (version === manifest.version) {
  fail(`package.json is already at ${version}`);
}

if (run("git", ["tag", "--list", `v${version}`])) {
  fail(`v${version} is already released`);
}

/** The changelog with a draft section for the version, from conventional commits. */
function withDraft(changelog) {
  const group = (heading, items) =>
    [
      `### ${heading}`,
      "",
      ...(items.length
        ? items.map((commit) => `- ${commit.description}`)
        : ["None"]),
    ].join("\n");

  const commits = commitsSince(since);

  // Breaking commits of any type go only under Breaking changes. It and
  // Performance are left out when they have no commits.
  const breaking = commits.filter((commit) => commit.breaking);
  const other = commits.filter((commit) => !commit.breaking);
  const performance = other.filter((commit) => commit.type === "perf");

  const groups = [
    ...(breaking.length ? [group("Breaking changes", breaking)] : []),
    group(
      "Features",
      other.filter((commit) => commit.type === "feat"),
    ),
    ...(performance.length ? [group("Performance", performance)] : []),
    group(
      "Fixes",
      other.filter((commit) => commit.type === "fix"),
    ),
  ];

  const section = `## ${version}\n\n${groups.join("\n\n")}\n`;
  const next = changelog.indexOf("\n## ");

  return next === -1
    ? `${changelog.trimEnd()}\n\n${section}`
    : `${changelog.slice(0, next + 1)}${section}\n${changelog.slice(next + 1)}`;
}

const changelog = readFileSync("CHANGELOG.md", "utf8");
const written = changelog.split("\n").includes(`## ${version}`);

// Notes written by hand may be uncommitted. Nothing else may be.
if (changed.join() !== (written ? "CHANGELOG.md" : "")) {
  fail(
    "Commit or discard your changes, except the version's CHANGELOG.md notes",
  );
}

/** Replaces a JSON file's one version value in place, keeping its formatting. */
function setVersion(path, current) {
  const text = readFileSync(path, "utf8");
  const field = (value) => `"version": "${value}"`;

  if (text.split(field(current)).length !== 2) {
    fail(`${path} must hold version ${current} exactly once`);
  }

  writeFileSync(path, text.replace(field(current), field(version)));
}

/** Lists the version in one of main's marketplaces. Entries for other plugins stay as they are. */
async function listPlugin({ marketplace, manifest, npmManifest, category }) {
  const listing = JSON.parse(readFileSync(marketplace, "utf8"));
  const { name } = JSON.parse(readFileSync(manifest, "utf8"));
  const npmPackage = JSON.parse(readFileSync(npmManifest, "utf8")).name;

  const entry = {
    name,
    source: { source: "npm", package: npmPackage, version },
    category,
  };

  listing.plugins = [
    entry,
    ...listing.plugins.filter((other) => other.name !== name),
  ];

  await writeFormatted(marketplace, JSON.stringify(listing));
}

/** Writes a file in the repository's format, so CI's format check passes. */
async function writeFormatted(path, text) {
  writeFileSync(
    path,
    await format(text, { ...(await resolveConfig(path)), filepath: path }),
  );
}

const pluginPath = "plugins/codex/plugin.json";
const plugin = JSON.parse(readFileSync(pluginPath, "utf8"));

/** Each host's marketplace on main and the plugin it lists. */
const listings = [
  {
    marketplace: ".agents/plugins/marketplace.json",
    manifest: pluginPath,
    npmManifest: "plugins/codex/package.json",
    category: "Coding",
  },
  {
    marketplace: ".claude-plugin/marketplace.json",
    manifest: "plugins/claude-code/.claude-plugin/plugin.json",
    npmManifest: "plugins/claude-code/package.json",
    category: "development",
  },
];

// Under npm, its own script runs through this Node, since Windows can't start
// the npm.cmd shim without a shell. tests/support/npm.ts does the same.
const npmCli = process.env.npm_execpath;
const npm = npmCli?.endsWith(".js") ? [process.execPath, npmCli] : ["npm"];
const branch = `chore/release-v${version}`;

const versioned = [
  "package.json",
  "package-lock.json",
  pluginPath,
  ...listings.map(({ marketplace }) => marketplace),
];

if (!written) writeFileSync("CHANGELOG.md", withDraft(changelog));

// Updates package.json and package-lock.json.
run(npm[0], [
  ...npm.slice(1),
  "version",
  version,
  "--no-git-tag-version",
  "--ignore-scripts",
]);

setVersion(pluginPath, plugin.version);
for (const listing of listings) await listPlugin(listing);

if (!requested) console.log(`The next version after ${latest} is ${version}.`);

if (!yes) {
  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  // Ctrl+C rejects the question, which counts as declining.
  const answer = await prompt
    .question(
      `Set the version to ${version}${written ? "" : " and drafted the notes in CHANGELOG.md"}. Edit the notes now if needed.\n` +
        "Commit, push and open the release pull request? [y/N] ",
    )
    .catch(() => "");

  prompt.close();

  // Keeps CHANGELOG.md, so edited notes survive for the next run.
  if (!/^y(es)?$/i.test(answer.trim())) {
    run("git", ["checkout", "--", ...versioned]);

    fail(
      written
        ? "Cancelled"
        : "Cancelled. CHANGELOG.md keeps the drafted notes for the next run. Discard them with: git checkout CHANGELOG.md",
    );
  }
}

// Formats the notes after any hand edits.
await writeFormatted("CHANGELOG.md", readFileSync("CHANGELOG.md", "utf8"));

run("git", ["switch", "--quiet", "--create", branch]);

run("git", [
  "commit",
  "--quiet",
  "-m",
  `chore(release): v${version}`,
  "--",
  "CHANGELOG.md",
  ...versioned,
]);

run("git", ["push", "--quiet", "--set-upstream", "origin", branch]);

const repository = manifest.repository.url
  .replace(/^git\+/, "")
  .replace(/\.git$/, "");

// GitHub's heading anchor drops the dots, as in #120-beta1.
const notes = `${repository}/blob/${branch}/CHANGELOG.md#${version.replace(/[^\w-]/g, "")}`;

const next = version.includes("-")
  ? `Run the Release workflow on \`${branch}\`, then close this pull request without merging.`
  : `Complete the checklist and keep this pull request a draft. Run the Release workflow on \`${branch}\` to publish and merge.`;

console.log(
  run("gh", [
    "pr",
    "create",
    "--base",
    "main",
    "--head",
    branch,
    "--draft",
    "--title",
    `chore(release): v${version}`,
    "--body",
    fillPullRequestTemplate({
      summary: `Prepare [v${version}](${notes}) for publication.`,
      checks:
        "The script checked the version against package.json and Git tags.",
      notes: `Review the release notes. ${next}`,
    }),
  ]),
);
