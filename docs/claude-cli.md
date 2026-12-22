# Claude Code CLI

Use this guide to find out which `claude` the service runs, which versions it
accepts, and how to fix readiness failures. For upgrade checks, see
[Claude execution verification](claude-verification.md).

Claude tasks run your installed `claude`. The package does not include one, and
the service never installs, updates or signs in to Claude Code. Install it from
the [Claude Code setup guide](https://code.claude.com/docs/en/setup).

## Supported versions

The service requires Claude Code 2.1.324 or newer, with no upper limit. It
rejects older versions and prereleases. It bundles Agent SDK 0.3.351. A newer
CLI release is accepted without being verified. See
[Qualifying Claude Code versions](claude-verification.md#qualifying-claude-code-versions).

## Which `claude` runs

1. When `SUBAGENT_PLATFORM_CLAUDE_PATH` is set, it names the executable as an
   absolute path. A relative path or a missing file blocks Claude tasks. The
   service does not fall back to `PATH` while the variable is set.
2. Otherwise, the service runs the first executable `claude` in an absolute
   directory on its own `PATH`. It skips relative and empty entries. On Windows,
   it runs `claude.exe` directly, including the binary behind npm’s launchers.

The service resolves symlinks to find the installed binary. The lookup runs
without a shell, so aliases and interactive shell setup do not apply. A `claude`
your terminal finds through an alias or a `PATH` set in `.zshrc` may differ from
the one the service sees. See
[Environment variables](configuration.md#environment-variables) for other
service overrides.

## When the version is checked

The service checks the version on first use, when the executable changes, or
when you choose **Recheck version**.

### Upgrade guidance

**Settings > About** offers upgrade commands for recognized native, WinGet,
Homebrew, global npm, apt, dnf and apk installs. RHEL 8 packages aren't
recognized, so upgrade those with `sudo dnf upgrade --refresh claude-code`.

## When the CLI isn't ready

A missing or unsupported CLI blocks new Claude tasks. Projects, task history and
the panel stay usable. The panel shows the readiness error, and `list_workers`
reports the selected executable, its version and the supported range.

| Message                             | Fix                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| not found on the service's PATH     | Install Claude Code, add its directory to the service's `PATH`, or set `SUBAGENT_PLATFORM_CLAUDE_PATH`. |
| older than the supported range      | Update it with the step the message names.                                                              |
| could not be run                    | Reinstall Claude Code, or point the override at a working copy.                                         |
| not a Claude Code release version   | Install a release. Prereleases aren't supported.                                                        |
| `SUBAGENT_PLATFORM_CLAUDE_PATH` ... | Fix or unset the override.                                                                              |

After fixing a launch failure, choose **Recheck version** in the panel. Calling
`start_task` also retries the check. Restart the service after changing its
environment.

A ready CLI can still fail when it starts a session, for example on
authentication or the network. Model discovery and task execution report those
failures when they happen. When
[managed policy](configuration.md#managed-policy) makes Claude Code refuse to
start, such as with a sign-in pin, the task shows the CLI's own text, which
names the fix, and the service log keeps its reason code.

## Sign-in expiry

Each task result reports when the stored claude.ai sign-in ends, and
`list_workers` returns the latest date as `readiness.credential_expires_at`.
From 10 days before, the panel shows the date and asks you to sign in again with
`claude auth login`. **Dismiss** hides it for a day. API keys have no date. The
service keeps the date in memory, so after a restart the warning returns with
the next task result.
