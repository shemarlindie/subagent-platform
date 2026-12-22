# Codex worker

[Install Codex CLI](https://learn.chatgpt.com/docs/codex/cli) 0.172.0 or later
on the service's `PATH` and run `codex login`. The worker supports x64 and ARM64
on macOS, Linux and Windows (preview).

Select **Codex** in the task form, or pass `provider: "codex"` to `start_task`.
If the task won't start, check the CLI path, version and sign-in in **Settings >
About**.

See [Session restrictions](configuration.md#session-restrictions) and
[Task continuation](task-continuation.md) for permissions and recovery.

## Windows

Use WinGet or install Codex globally with npm. Restart the service after
changing `PATH`. The worker requests
[MXC](https://developers.openai.com/codex/windows/) when available unless your
settings or managed policy select a sandbox.

**Settings > Codex** warns when no sandbox is set up, such as when MXC is
unavailable. Every command then needs approval and runs without a sandbox, and
**Read only** can't run any. **Full access** isn't affected. Run `codex` once in
a terminal under the service account and complete its sandbox setup. Then choose
**Settings > About > Recheck version**.

## Upgrade guidance

**Settings > About** shows upgrade commands for recognized standalone, WinGet,
Homebrew and global npm installs. For other installs, choose the matching tab in
the linked guide.

## For maintainers

### Qualify a candidate CLI

From the checkout, build the plugin and put the candidate CLI's directory first
on `PATH`. Use an absolute path outside the checkout.

```sh
npm run build
PATH="/absolute/path/to/candidate/bin:$PATH" SUBAGENT_PLATFORM_LIVE_VERIFY=1 \
  node scripts/verify-live-codex.mjs
```

In PowerShell, put the candidate first on `$env:Path`, set
`$env:SUBAGENT_PLATFORM_LIVE_VERIFY = "1"` and run the same Node command.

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

Successful scenarios delete their native sessions. A failed run can leave files
under `sessions` or `archived_sessions` in the Codex home used for the run.

Read the [release notes](https://github.com/openai/codex/releases) for every
version since the qualified one, and handle changes that affect tasks.

When a newer candidate passes, set `qualified` in
`src/providers/codex/service/configuration/executable.ts` to its version.

### Check the Windows sandbox and service loss

These scenarios run on x64 and ARM64. Their projects and blocked folders are
temporary folders in your home folder, because sandboxes can write to Temp.

| Scenario    | Checks                                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `sandbox`   | **Ask for approval** writes in the project, **Read only** reads it, and neither writes outside. Nothing is approved.                 |
| `interrupt` | Interrupting a turn stops its sandboxed command and that command's background process.                                               |
| `service`   | Killing the isolated service does the same. A new service then continues the same session.                                           |
| `approved`  | Killing the service stops a command approved to run outside the sandbox. The result reports what happened to its background process. |

`command_exit_ms` is the time the command took to stop. The checks wait past the
time its late write was due.

Claude shares the `interrupt` and `service` checks. See
[Live Claude checks](claude-verification.md#live-claude-checks).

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
docker buildx build --load --network=none -t codex-policy-probe:0.172.0 .
```
