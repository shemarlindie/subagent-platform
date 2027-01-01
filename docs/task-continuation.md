# Task continuation and service state

Use this guide to continue or recover a task, update the plugin, and back up or
delete your data.

## Continue a task

Send a follow-up to resume a finished, failed or interrupted task. If the
settings source or access changes, the worker may need
[another review](panel-guide.md#review-a-checkout). A change of source, reduced
access or an unknown previous scope starts a fresh session with only unsent
messages. Include any context the worker needs.

If a session is missing or Claude created it on another computer, a **New
session** restores the original request and as much recent conversation as fits.
After an access reset it restores only messages since that reset. A command such
as `/compact` needs the saved session and fails instead. Other errors, such as
an unreadable transcript, fail the turn and keep your message for another try.

A Codex worker's child agents can keep running after it replies. Their results
don't wake it, so ask it to check on them.

The service recreates a removed worktree from its branch, or from the original
commit if the branch is gone. It stops if Git still lists the task branch
elsewhere, or the missing worktree has another branch, a detached HEAD or staged
changes. If you moved the folder, put it back and check your work. If you
deleted it and can discard its staged changes, run
`git worktree remove <missing-path>` from the project, then retry.

## Reconnect after a restart

Closing your app doesn't stop its tasks. The service the plugin started exits
about 15 seconds after your last app disconnects and its tasks finish. A task
waiting for a tool decision or an answer to a question keeps it running.
Delegated project reviews survive restarts and use no worker slot or task
runtime while waiting.

After a restart, tasks that were running show as interrupted. Send a message to
continue. Messages the worker hadn't received are kept, and steers move to the
front of the queue. A Codex turn that had already replied finishes instead.

If the service loses contact with Codex mid-turn, it stops Codex and interrupts
the turn. On Windows and in WSL, a command that Claude Code started can keep
running if the service exits unexpectedly.

If your tasks are missing, check that the service uses the same
[data directory](configuration.md#environment-variables).

### Resolve uncertain messages and Codex crashes

For tasks that Codex works on, ask in chat why the task stopped and what to do
next, or use the Codex panel:

- **Codex may already have received a message:** ask to send it again or drop
  it, or choose **Send again** or **Don’t resend**. Sending it again can repeat
  its work. Later messages wait for your choice.
- **Codex exited or didn't stop cleanly:** a command it started may still be
  running. Check for one, then ask to retry or choose **Retry turn**. Until
  then, the queue stays paused, and archiving the task keeps its worktree.

## Updates and service handoff

After a plugin update, the new version asks the old service to finish. Running
turns get up to 10 minutes before they're interrupted, and queued tasks start on
the new version. The panel shows **Updating…** meanwhile.

The plugin never stops a service you started yourself, such as with
`npm run dev`. Give a development service its own `SUBAGENT_PLATFORM_DATA` and
`PORT` so the plugin doesn't find it. See
[Service handoff](architecture.md#service-handoff) for how versions are
compared.

### Pin a version in Codex

Add the marketplace at a release tag, `v0.14.0` or later. This example pins
`v0.16.0`.

```sh
codex plugin marketplace remove shemarlindie
codex plugin marketplace add shemarlindie/subagent-platform@v0.16.0
codex plugin add subagent-platform@shemarlindie
```

To follow new releases again, remove the marketplace and add it without a tag.

## Preserve service state

Windows and each WSL2 distro keep separate data and worker sessions, so back up
each one you use.

1. Close your apps and wait for the service to exit.
2. Back up the whole data directory, `~/.local/share/subagent-platform` by
   default. Copying only the database can miss recent changes.
3. Back up your Claude Code and Codex session files too, such as `~/.claude` and
   `~/.codex`. Workers need them to resume, and Codex needs them restored to the
   same `CODEX_HOME`.

To undo a database migration, see
[Restore a backup](database.md#restore-a-backup).

## Delete service data

Uninstalling a plugin keeps the data directory,
`~/.local/share/subagent-platform` by default. It holds your tasks, settings and
the worktrees the service creates. For older installations, check
[which directory the service uses](configuration.md#legacy-names).

1. Finish or stop all tasks, then save any changes you want to keep from task
   worktrees.
2. Uninstall the plugin wherever you installed it, close those apps and wait for
   the service to exit.
3. Delete the data directory. Windows and each WSL2 distro have their own.
4. In each repository you used, run `git worktree prune`, then delete the task
   branches you no longer need. In WSL2, skip pruning if the repository has
   [worktrees made by Git for Windows](wsl.md#projects-and-limits).
