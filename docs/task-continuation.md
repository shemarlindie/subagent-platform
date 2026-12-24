# Task continuation and service state

Use this guide to choose a workspace, continue a task, and keep service state
across restarts, updates and backups.

- [Configuration](configuration.md) covers environment variables, task defaults,
  repository approvals and permissions.
- The [panel guide](panel-guide.md) covers task controls.

## Start a task

1. Choose an [approved folder](configuration.md#repository-access) or add one
   through **Manage projects… → Add project**.
2. Choose a workspace:
   - `current_repo`, the initial default, uses the approved folder, including
     staged, unstaged and untracked files. It accepts only revision `HEAD`.
   - `worktree` creates a separate checkout on a task branch from a committed
     revision, `HEAD` by default. It needs a Git repository with a commit.
     Merging its changes is up to you.
3. Select the worker profile and limits, then submit the task.

## Continue a task

Send a message in Chat, or call `send_message` from the parent agent, to start
another turn on a completed, failed or interrupted task. A running turn also
accepts queued messages and steers.

A follow-up resumes the saved session on its original host. Chat shows **New
session** if there is no saved session, the session belongs to another host, or
the worker confirms its session is missing. The new prompt includes the original
request and as much recent conversation as fits. Commands that need the saved
session fail instead. Other errors, such as an unreadable Claude transcript,
fail the turn and keep the session and message for a retry.

A Codex parent can reply while its children keep working. You can send a
follow-up or stop the task. A follow-up sent while the task's server is shutting
down runs after the next server starts.

A child’s reply does not wake the parent. If child agents were enabled when the
parent was created, you can ask it to use `subx_child_result` to list its
children or read a finished child’s exact answer, even after a restart.

An isolated worktree removed with **Remove worktree** or by archive cleanup is
recreated on the next turn from the task's branch, or from its base commit if
the branch was deleted too.

## Reconnect after a restart

Start the service with the same `SUBAGENT_PLATFORM_DATA` value, then check the
task list. The data directory holds the database, worktrees and admin token.

Disconnecting a client leaves its tasks running. A service the plugin started
exits about 15 seconds after its last client disconnects and its tasks finish. A
task waiting for input counts as unfinished. Services started another way run
until you stop them.

A clean shutdown interrupts active turns. After an unexpected restart, turns
show as interrupted. A message the worker hadn't received yet goes with the next
turn. Unused steers move to the front of the queue. Resume the queue or send a
message to continue.

Claude and Codex exit with the service. On Windows, a command that Claude Code
started can keep running if the service exits unexpectedly. A Codex turn whose
reply was already published completes after the restart. When the service loses
contact with a running Codex turn, it stops Codex and interrupts the turn. If
Codex never received the prompt, choose **Retry turn** to send it.

### Resolve uncertain messages and Codex crashes

If Chat says Codex may already have received a message, choose **Send again** to
submit a fresh copy or **Don’t resend** to skip it. Later messages wait for your
choice.

If Codex exits on its own or doesn't stop cleanly, a command may still be
running. The task fails with that warning and the queue stays paused. Choose
**Retry turn** to continue. Archiving the task keeps its worktree. When **Remove
worktree** is available, it keeps the branch. Discarding edits requires a second
confirmation.

## Updates and service handoff

A plugin update installs the new version while the old version's service may
still run. The next stdio proxy to start compares itself with that service. It
reads `version`, `apiVersion` and `launcher` from `/health` and `installRoot`
from `service.json`. Versions compare by semver precedence, so a prerelease such
as `0.2.0-beta.1` is older than `0.2.0`. `apiVersion` changes only when a
release breaks the previous release's proxy, so most updates keep it.

| Running service                                                         | The proxy                                                                       |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Started another way (`npm run dev`, `npm start`, a supervisor)          | Uses it if `apiVersion` matches. Otherwise refuses. It never stops the service. |
| Started by a proxy, newer                                               | Uses it if `apiVersion` matches. Otherwise asks you to update the plugin.       |
| Started by a proxy, same version and `apiVersion`, installation present | Uses it.                                                                        |
| Any other proxy-started service                                         | Asks it to drain, then starts the new version once it exits.                    |

A draining service starts no new turns. It lets running turns finish for up to
10 minutes, then interrupts the rest as a restart does. Queued tasks stay
queued, and the new service starts them. Meanwhile the panel header shows
**Updating…**. The new proxy forwards calls to the old service only while it has
running turns and speaks the same API. Otherwise, calls wait for the new
service. Once the old service exits, the proxy that asked it to drain starts the
new version, and the other proxies reconnect to it.

Give development services their own `SUBAGENT_PLATFORM_DATA` and `PORT` so an
installed plugin never finds them.

### Pin a version in Codex

Add the marketplace at a release tag, `v0.14.0` or later. This example pins
`v0.16.0`.

```sh
codex plugin marketplace remove shemarlindie
codex plugin marketplace add shemarlindie/subagent-platform@v0.16.0
codex plugin add subagent-platform@shemarlindie
```

To follow new releases again, remove the marketplace and add it without a tag.

## Raise a task budget

Runtime and cost limits accumulate across turns. While the task is idle, use the
budget controls in Chat to raise a limit without sending a message. A
`send_message` call can also carry a `budget` update.

- Each limit can only increase. `null` removes it, and an unlimited limit cannot
  become finite.
- Budget updates affect that task only. Settings changes apply to new tasks.
- Runtime includes time spent waiting for input. A higher limit takes effect
  when the next turn starts. Until then, Codex and its remaining child work keep
  the current deadline. The service can enforce it only while connected to the
  worker. Raise or remove an exhausted limit before resuming the queue.
- Cost is checked at response boundaries, so the response that crosses a limit
  can exceed it. Usage from interrupted turns may be missing.

## Preserve service state

1. Stop the service gracefully.
2. Back up the full data directory, including the SQLite files and worktrees.

Copying only a live SQLite database can miss its write-ahead log. Backing up the
data directory alone may miss native transcripts. Keep the original worker's
session data on the machine that owns the worktrees. For Codex, keep the same
resolved [Codex home](configuration.md#session-restrictions). A backup on
another machine does not guarantee native session continuation.

[Database](database.md) covers migrations and
[restoring a pre-migration backup](database.md#restore-a-backup).

### Delete service data

Uninstalling a plugin keeps the data directory,
`~/.local/share/subagent-platform` by default. It holds your tasks, settings and
the worktrees the service creates. For older installations, check
[which directory the service uses](configuration.md#legacy-names).

1. Finish or stop all tasks, then save any changes you want to keep from task
   worktrees.
2. Uninstall the plugin wherever you installed it, close those apps and wait for
   the service to exit.
3. Delete the data directory.
4. In each repository you used, run `git worktree prune` and delete the task
   branches you no longer need.

## Troubleshooting

For port conflicts and worker startup failures, see
[Installation troubleshooting](../README.md#troubleshooting).

- If the proxy can't authenticate, check the
  [admin token](configuration.md#admin-token) and data directory on both sides.
- If a turn starts a new session, check the
  [original host and session data](#continue-a-task).
- If startup rejects the database, check the
  [migration history](database.md#migration-application).

[Host capabilities](host-capabilities.md) covers host integration limits.
