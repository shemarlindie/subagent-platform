# Worker verification

Use this guide when you change the minimum Claude Code or Codex version, update
the Agent SDK, or need to check a worker against a live model. Live checks make
model calls with your own sign-in, so `npm test` leaves them out.

## Qualifying Claude Code versions

Run these checks when changing the [minimum CLI](claude-cli.md) or the Agent
SDK. Update `claudeCliSupport` in
`src/providers/claude/service/configuration/executable.ts`. A test checks the
recorded SDK version against the installed package.

1. Read the
   [Agent SDK](https://github.com/anthropics/claude-agent-sdk-typescript/blob/main/CHANGELOG.md)
   and
   [Claude Code](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)
   release notes for every version after the recorded `sdk` and `paired`
   versions, and handle changes that affect tasks.
2. Run `npm test`, which includes type checks. Recorded fixtures cover the SDK
   message mapping. The packed-artifact suite checks model discovery when a
   supported CLI is installed and skips that check otherwise. Typecheck fails
   when the SDK adds a message type, system subtype or assistant error. Check
   how `src/providers/claude/service/events/activity.ts` presents it, then list
   it in `sdk-message-coverage.ts` beside that file.
3. Run the [live Claude checks](#live-claude-checks) on the paired and minimum
   versions, selected through `PATH` or `SUBAGENT_PLATFORM_CLAUDE_PATH`.
4. In a live task from the panel, steer, interrupt, answer a question and run
   `/compact`. Tasks rely on how Claude Code parses commands, and on the output
   `/compact` prints in place of a result. Compare the built-in commands the
   SDK's `supportedCommands()` lists with `supportedCommands` in
   `src/providers/claude/service/configuration/task-policy.ts`, and add new ones
   that work in a task. Tasks refuse the rest.
5. Run `npm run check:claude-policy`. It checks managed settings and permission
   modes with a temporary policy and no model calls. If the check fails, the
   panel may show a blocked mode as available, and sandboxed tasks may fail to
   start.

Record the SDK's paired version, `claudeCodeVersion` in the SDK's
`package.json`, as `paired`. Consider raising the minimum if the upgrade
requires it or it would simplify the code. Choose the lowest version that does
the job. Check the current stable and latest releases with
`npm view @anthropic-ai/claude-code dist-tags`.

## Live Claude checks

Run `npm run build` first. Each run covers one scenario in a temporary project
with a small cost limit and records full events. The runner approves Claude
settings only for its disposable checkouts. Only `parity` enables external MCP
servers, including any enabled personal servers.

```sh
SUBAGENT_PLATFORM_LIVE_VERIFY=1 npx tsx scripts/verify-live-claude.mjs <scenario>
```

| Scenario    | Checks                                                                                                                                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read`      | A reviewer task reads a file with the native Read tool. This is the default scenario.                                                                                                                                                                                       |
| `edits`     | Recorded file edits. See [Edit recording](#edit-recording).                                                                                                                                                                                                                 |
| `folders`   | Folders without Git or commits: edits in Claude Code's sandbox, a blocked outside write, blocked `.git` writes and a resumed session. Run it with `edits` when you qualify a CLI or SDK version.                                                                            |
| `resume`    | The worker asks a native question, and the session resumes after the answer.                                                                                                                                                                                                |
| `sandbox`   | Claude Code's sandbox with the sandbox setting on: a workspace write runs, and writes to home and `.git/hooks` and a local listener are blocked. Unsandboxed retries are denied. Where Bash can't be sandboxed, it checks that a refused message arrives with the next one. |
| `mcp`       | A task started and completed through the built stdio MCP server.                                                                                                                                                                                                            |
| `budget`    | Budget enforcement. The task is expected to fail on its cost limit.                                                                                                                                                                                                         |
| `parity`    | Claude Code settings loading, with default settings and a project-local skill, `.mcp.json` stdio server and `PreToolUse` hook. It approves only fixture tools and runs a subagent.                                                                                          |
| `isolated`  | Settings loading off excludes the project hook and external MCP servers. A second task keeps settings on with user MCP off, checking that the hook runs while external servers stay absent. Both tasks read a file.                                                         |
| `token`     | A worktree task in the data directory can't read a fake admin token with the Read tool or `cat`, with the sandbox off and on, or with Python when sandboxed. It still reads its own files. Run it when you qualify a CLI version.                                           |
| `interrupt` | Windows only. Interrupting a turn in the packaged service stops an approved command and its background process.                                                                                                                                                             |
| `service`   | Windows only. A new service continues the session after the packaged one is killed. The result reports whether the command kept running.                                                                                                                                    |

In PowerShell, set `$env:SUBAGENT_PLATFORM_LIVE_VERIFY = "1"` and run
`npx tsx scripts/verify-live-claude.mjs read`. Where Claude Code can't sandbox
Bash, `folders` and `token` skip their sandbox checks.

Tasks run on `claude-haiku-5-5` at `medium` effort to keep costs low. The full
ID matters because Claude Code runs Sonnet for the `haiku` alias in plan mode,
where read-only profiles start. Set `SUBAGENT_PLATFORM_LIVE_MODEL` to a model ID
or alias, or `SUBAGENT_PLATFORM_LIVE_EFFORT` to `default` or a reasoning value,
to override them. An empty value inherits the Claude Code default:

```sh
SUBAGENT_PLATFORM_LIVE_VERIFY=1 SUBAGENT_PLATFORM_LIVE_MODEL=sonnet \
  SUBAGENT_PLATFORM_LIVE_EFFORT=high npx tsx scripts/verify-live-claude.mjs read
```

Run `parity` and `isolated` together before releasing settings-loading or MCP
policy changes.

### Edit recording

Run the `edits` scenario whenever you qualify a CLI or SDK version. It checks
Write, Edit, NotebookEdit, large files, command edits, subagent edits and turn
end through `list_messages` and `get_message` in `default`, `auto` and
`bypassPermissions` modes. Its four tasks have cost limits of $1.50, $0.25,
$0.25 and $0.50.

The script saves raw hook responses to `edit-hooks.json` in its temporary
evidence directory, even when it fails. Review and sanitize them before you
commit them as fixtures.

Some cases have no live coverage:

- The service always sets the Bash edit diff flag and closes each query at turn
  end, so the scenario never runs without either.
- Only synthetic mapping tests cover staged results.
- A run whose CLI omits the optional `gitDiff` status doesn't verify that field.

## Qualify a candidate Codex CLI

From the checkout, build the plugin and put the candidate CLI's directory first
on `PATH`. Use an absolute path outside the checkout.

```sh
npm run build
PATH="/absolute/path/to/candidate/bin:$PATH" SUBAGENT_PLATFORM_LIVE_VERIFY=1 \
  npx tsx scripts/verify-live-codex.mjs
```

In PowerShell, put the candidate first on `$env:Path` and set
`$env:SUBAGENT_PLATFORM_LIVE_VERIFY = "1"`.

The runner extracts the package and makes model calls in disposable projects
using the candidate CLI and its signed-in Codex home. It disables project
settings and integrations. This check does not cover those settings or desktop
history.

Check the printed CLI path. Results name the build, CLI, model and outcome.
Append scenario names to run a subset. Windows and Linux run `reads` by default.
You can also select it on macOS. Windows also runs the
[sandbox and service loss checks](#check-the-windows-sandbox-and-service-loss).

- `command` checks token usage, compaction, archive, restore and deletion in a
  Git checkout.
- `folder` runs a task in a non-Git folder.
- `children` keeps a worktree while a child finishes after its parent, resumes
  the parent after server retirement, retrieves the child's answer and releases
  the worktree.
- `crash` stops a task's app-server during a command and checks that removing
  the dirty worktree requires confirmation.
- `reads` checks that a researcher can read a fresh worktree file and an
  attachment on a follow-up turn.

The runner deletes its sessions, even after a failure, and prints the IDs of any
it can't. Stopping it early can leave files under `sessions` or
`archived_sessions` in the Codex home.

Read the [release notes](https://github.com/openai/codex/releases) for every
version since the qualified one, and handle changes that affect tasks. Check
that Codex's [tool size limits](mcp-reference.md#parent-delegation-protocol)
haven't changed.

When a newer candidate passes, set `qualified` in
`src/providers/codex/service/configuration/executable.ts` to its version.

### Check the Windows sandbox and service loss

These scenarios run on x64 and ARM64. Their projects and blocked folders are
temporary folders in your home folder, because sandboxes can write to Temp.

Codex's sandbox can't start commands in an SSH session. Over SSH, sign in on the
PC with the same account, then run the checks in its desktop session:

```powershell
$env:SUBAGENT_PLATFORM_LIVE_VERIFY = "1"
powershell -ExecutionPolicy Bypass -File scripts/live-windows-over-ssh.ps1 "npx tsx scripts/verify-live-codex.mjs"
```

| Scenario    | Checks                                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `sandbox`   | **Ask for approval** writes in the project, **Read only** reads it, and neither writes outside. Nothing is approved.                 |
| `interrupt` | Interrupting a turn stops its sandboxed command and that command's background process.                                               |
| `service`   | Killing the isolated service does the same and stops Codex's server. A new service then continues the same session.                  |
| `approved`  | Killing the service stops a command approved to run outside the sandbox. The result reports what happened to its background process. |

`exit_ms` lists how long each process took to stop, or `null` if it kept
running.

Claude has the same `interrupt` and `service` checks in its
[live scenarios](#live-claude-checks).

### Check Linux managed policy

When qualifying a new minimum CLI version, run `npm run check:codex-policy` from
the checkout with the image cached in the active Docker context. The CLI reads a
local policy fixture while signed out and offline. It checks the reported
sandbox mode, approval reviewer and guardian setting, and that the service
parser preserves them. It does not check whether that policy is enforced in a
signed-in task.

The binary version and image tag must both match the configured worker minimum.
Update both when raising the minimum. Place the static Linux binary for the
Docker host's architecture in an empty directory as `codex`. Add this
`Dockerfile` and build from that directory.

```dockerfile
FROM scratch
COPY --chmod=0555 codex /bin/codex
WORKDIR /etc/codex
```

```sh
docker buildx build --load --network=none -t codex-policy-probe:0.173.0 .
```
