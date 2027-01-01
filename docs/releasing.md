# Releasing and CI

Maintainers use this guide to publish versions and keep CI running.
[Build](development.md#build) covers the release package, and
[Install a local build](development.md#install-a-local-build) covers testing it
in either host.

## Release a version

Users add `main`'s marketplace, `.agents/plugins/marketplace.json` for Codex or
`.claude-plugin/marketplace.json` for Claude Code. It installs the plugin from
npm at the exact version it lists, so a version reaches users once `main` lists
it. Use the `release` skill to go through these steps with an agent.

1. After a prerelease, [start from its notes](#publish-a-prerelease). On an
   up-to-date `main`, run `npm run release:prepare`. To choose the version
   yourself, pass it: `npm run release:prepare -- 1.2.0`.
2. When it asks to confirm, check the version and review the drafted notes in
   `CHANGELOG.md`, which become the GitHub release notes. Rewrite them for users
   where needed: what changed, and anything they must do by hand. Then confirm,
   and keep the pull request it opens a draft. Pass `--yes` to skip the
   confirmation, then review the notes on the branch.
3. Complete the draft's checklist, then run the **Release** workflow on the
   branch in GitHub Actions. It publishes the version and merges the pull
   request with a merge commit to keep the tagged commit in `main`'s history.
   Don't merge release pull requests by hand.

`release:prepare` picks the next version from the conventional commits since the
last final release: major for a breaking change, minor for a `feat` and patch
otherwise. Before 1.0, a breaking change bumps the minor version. It drafts the
notes unless `CHANGELOG.md` already has a `## <version>` section. After you
confirm, it creates `chore/release-v<version>`, updates the package version and
both marketplaces, commits, pushes and opens a draft pull request. If you
decline, it keeps your notes for the next run. It needs the `gh` CLI, signed in.

`main` also lists `subagent-extension-for-codex`, the plugin's previous ID, at
its last version, so existing installs keep working. Releases leave that entry
alone.

The merge must follow the publish. If `main` lists an unpublished version,
updates fail and keep the installed version, and Codex doesn't retry until
`main`'s marketplace changes again. The workflow merges only after the publish
and installs pass, and the **Listed version published** check guards against
other merges. When a pull request adds a plugin or raises its listed version,
the check fails until npm has the version and `v<version>` points at the pull
request's head commit. A rollback only needs the version's tag and npm package.
The workflow re-runs the check before merging.

### Publish a prerelease

Use a prerelease to test the published package or share it with testers.
Otherwise, use a local build.

Pass a version with a suffix, such as `1.2.0-rc.1`, to `release:prepare`. It
pushes the release branch without a pull request. Run the command it prints to
start the **Release** workflow, which publishes under the npm `next` tag and
deletes the branch once the installs pass.

Testers [pin the prerelease's tag](#pin-a-version) and stay on it, even after
the final release.

If testing finds a problem, fix it on `main` and publish the next prerelease,
such as `1.2.0-rc.2`.

Every version's notes cover everything since the last final release:

- For the next prerelease or the final release, copy the latest prerelease's
  section from its tag on GitHub into `CHANGELOG.md` on `main`. Change its
  heading and add what changed since. Leave it uncommitted and run
  `release:prepare`.
- Leave fixes for bugs that only a prerelease had out of the final notes.

### Pin a version

Add the marketplace at a release tag, `v0.17.0` or later for Claude Code and
`v0.14.0` or later for Codex. Both apps share a service, so if you use both, pin
the same version in each. Then restart the apps.

**Claude Code:**

```sh
claude plugin marketplace remove shemarlindie
claude plugin marketplace add shemarlindie/subagent-platform@v0.19.1
claude plugin install subagent-platform@shemarlindie
```

**Codex:**

```sh
codex plugin marketplace remove shemarlindie
codex plugin marketplace add shemarlindie/subagent-platform@v0.19.1
codex plugin add subagent-platform@shemarlindie
```

To follow new releases again, run the same commands without the tag. An older
version can't open a database that a newer one migrated, so you may need to
[restore a backup](database.md#restore-a-backup) first.

### Roll back

To roll back, open a pull request that sets only the plugin's marketplace
`version` to an earlier release, in one marketplace or both. It can merge at
once.

### Recover from a failure

If the workflow fails before its npm publish step, fix the problem on the branch
and run it again. A prerelease's branch never merges, so put its fix on `main`
too. Once either package is published, the version is spent, because npm
versions can't be republished. If the publish job fails before it creates the
GitHub release, re-run the failed jobs, which skip a package this commit already
published. If the fix needs a new commit, make it on `main`, close any release
pull request without merging and pass the next version to `release:prepare`.

If an install fails because npm returns 404 for the tarball, npm's CDN hasn't
caught up yet. Wait a few minutes and re-run the failed jobs.

If the merge job fails after publishing, `main` keeps listing the previous
version, so users stay on it. Re-run the job, which covers a flaky check or a
slow re-run. If a new conflict with `main` blocks the merge, merge `main` into
the branch, then merge the pull request yourself with a merge commit. Its head
has moved past the tag, so **Listed version published** now fails. Disable the
**Listed version published** ruleset for the merge and enable it again right
after. The tagged commit stays in `main`'s history through the merge.

Any other push to the branch after publishing also moves its head past the tag,
and the merge job refuses to merge it. Drop the push and re-run the job, or
release a new version.

### What the workflow does

[`release.yml`](../.github/workflows/release.yml) runs the CI checks, publishes
the Claude Code package and then the Codex one, tags the commit, creates the
GitHub release and installs both plugins from the tag on each system. For a
final release it then merges the pull request and starts CI on `main`, which
GitHub doesn't do for merges a workflow makes.

Pin the Codex install checks in both CI and Release to the minimum supported
worker CLI. See [Codex worker setup](codex-cli.md) and
[qualifying a candidate CLI](worker-verification.md#qualify-a-candidate-codex-cli).

## npm publishing

The publish job uses npm trusted publishing, configured on npmjs.com for each
package with workflow `release.yml` and direct `npm publish` allowed. If a
prerelease fails to set the `next` tag, also allow `npm dist-tag`. The job
installs npm 11.21.0, because Node 24's bundled npm can't set dist-tags through
OIDC. Trusted publishing can only be set up once a package exists, so a new
package's first publish needs a temporary `NPM_TOKEN` secret: a granular token
that can publish new packages in the scope without a one-time password. After
that publish, set up trusted publishing, delete the secret and revoke the token.

## Repository settings

The workflow relies on these settings:

- **Enable release immutability** under **Settings → General → Releases** locks
  each published release's tag and assets.
- A tag ruleset for `v*` has **Restrict updates** and **Restrict deletions** and
  an empty bypass list. It covers tags without a published release. Creations
  stay unrestricted, because GitHub Actions can't be a bypass actor and the
  workflow creates the tags.
- A branch ruleset on `main` requires the **Listed version published** check
  with no bypass actors, so a release pull request can't merge before its
  publish. It must allow merge commits, which the Release workflow uses.

## CI

[CI](../.github/workflows/ci.yml) runs Vitest and Playwright on Ubuntu and
Windows x64 for pull requests. Pushes to `main`, manual runs, and releases also
run both suites on macOS and Windows ARM64. To check those platforms before
merging, run CI by hand on the branch. Ubuntu runs source checks. Ubuntu and
Windows run the
[Claude Code pane checks](claude-code-mod.md#build-and-verification).

`dev/ci-runner` and the `MACOS_RUNNER` variable can run the macOS checks on a
self-hosted runner. Neither is in use now.
