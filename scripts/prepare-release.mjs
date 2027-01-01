// Pushes a release branch cut from an up-to-date main. Final releases also get a
// draft pull request.
//   npm run release:prepare [-- [--yes] [<version>]]
// The script infers the version from conventional commits and drafts missing
// release notes. Unless you pass --yes, it pauses for review before committing
// and pushing. See docs/releasing.md for publishing.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

import { format, resolveConfig } from "prettier";
import { valid } from "semver";

import { confirm } from "./confirm.mjs";
import { hosts, pluginName, readJson } from "./host-plugins.mjs";
import { npmCommand } from "./npm-command.ts";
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

const manifest = readJson("package.json");

// main is at the last final release, since prerelease branches never merge.
const last = `v${manifest.version}`;

const tags = run("git", ["tag", "--list", "v*", "--sort=-v:refname"]).split(
  "\n",
);

/** Conventional commits since the last release. Other commits are left out. */
const commits = run("git", ["log", "--format=%B%x00", `${last}..HEAD`])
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
  const [major, minor, patch] = manifest.version.split(".").map(Number);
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
const newest = tags.find((tag) => !tag.includes("-"));

if (newest !== last) {
  const unfinished = `${newest} was released, but main is still at ${last}. Make sure its Release workflow completed and its pull request merged.`;
  if (!requested) fail(`${unfinished} To skip it, pass a version.`);
  // Passing a version is how you move on from a release you gave up on.
  console.warn(unfinished);
}

const version = requested ?? nextVersion();

if (extra.length || valid(version) !== version) {
  fail("Usage: npm run release:prepare [-- [--yes] [<version>]]");
}

if (tags.includes(`v${version}`)) {
  fail(`Tag v${version} already exists`);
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

  return `${changelog.slice(0, next + 1)}${section}\n${changelog.slice(next + 1)}`;
}

const changelog = readFileSync("CHANGELOG.md", "utf8");
const written = changelog.split("\n").includes(`## ${version}`);

// Notes written by hand may be uncommitted. Nothing else may be.
if (changed.some((path) => !written || path !== "CHANGELOG.md")) {
  fail(
    "Commit or discard your changes, except the version's CHANGELOG.md notes",
  );
}

/** Writes a file in the repository's format, so CI's format check passes. */
async function writeFormatted(path, text) {
  writeFileSync(
    path,
    await format(text, { ...(await resolveConfig(path)), filepath: path }),
  );
}

if (!written) writeFileSync("CHANGELOG.md", withDraft(changelog));
if (!requested) console.log(`The next version after ${last} is ${version}.`);

const prerelease = version.includes("-");

if (!yes) {
  const accepted = await confirm(
    `${written ? "" : "Drafted the notes in CHANGELOG.md. "}Edit the notes now if needed.\n` +
      `Set the version to ${version}, commit${prerelease ? " and push without a pull request" : ", push and open the release pull request"}?`,
  );

  if (!accepted) {
    fail(
      written
        ? "Cancelled"
        : "Cancelled. CHANGELOG.md keeps the drafted notes for the next run. Discard them with: git checkout CHANGELOG.md",
    );
  }
}

const branch = `chore/release-v${version}`;
run("git", ["switch", "--quiet", "--create", branch]);

// Formats the notes after any hand edits.
await writeFormatted("CHANGELOG.md", readFileSync("CHANGELOG.md", "utf8"));

// Updates package.json and package-lock.json.
const [npm, npmArgs] = npmCommand(["version", version]);
run(npm, [...npmArgs, "--no-git-tag-version", "--ignore-scripts"]);

// Lists the version in each host's marketplace.
for (const [host, { marketplace }] of Object.entries(hosts)) {
  const listing = readJson(marketplace);
  const name = pluginName(host);
  const entry = listing.plugins.find((plugin) => plugin.name === name);

  entry.source.version = version;
  await writeFormatted(marketplace, JSON.stringify(listing));
}

run("git", [
  "commit",
  "--quiet",
  "-m",
  `chore(release): v${version}`,
  "--",
  "CHANGELOG.md",
  "package.json",
  "package-lock.json",
  ...Object.values(hosts).map(({ marketplace }) => marketplace),
]);

run("git", ["push", "--quiet", "--set-upstream", "origin", branch]);

const repository = manifest.repository.url
  .replace(/^git\+/, "")
  .replace(/\.git$/, "");

// GitHub's heading anchor drops the dots, as in #120-beta1.
const notes = `${repository}/blob/${branch}/CHANGELOG.md#${version.replace(/[^\w-]/g, "")}`;

console.log(
  prerelease
    ? `Review the notes: ${notes}\nThen publish with: gh workflow run release.yml --ref ${branch}`
    : run("gh", [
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
          checks: "The script checked the version against Git tags.",
          notes: `Review the release notes. Complete the checklist and keep this pull request a draft. Run the Release workflow on \`${branch}\` to publish and merge.`,
        }),
      ]),
);
