# Task continuation and service state

Use this guide to continue or recover a task, update the plugin, and back up or
delete your data.

## Continue a task

Send a follow-up to a finished, failed or interrupted task. It resumes the
worker's saved session. If the settings source or access changed, the worker may
need [another review](panel-guide.md#review-a-checkout) or a fresh session. When
the worker loses access or an older task has no record of its settings source,
the fresh session receives only unsent messages. Include any context it needs in
your follow-up.

If a session is missing, or Claude's was created on another computer, the task
starts a **New session** with the original request and as much recent
conversation as fits. After an access reset, it restores only the conversation
since that reset. A command such as `/compact` needs the saved session, so it
fails instead. Any other error, such as a transcript that can't be read, fails
the turn and keeps your message for another try.

A Codex worker's child agents can keep running after it replies. Their results
don't wake it, so ask it to check on them.

A worktree that was removed is created again from its branch, or from the
original commit if the branch is gone.

## Reconnect after a restart

Closing your app doesn't stop its tasks. The service the plugin started exits
about 15 seconds after your last app disconnects and its tasks finish. A task
waiting for tool approval keeps it running. Project reviews survive a service
restart and use no worker slot or task runtime while waiting.

After a restart, tasks that were running show as interrupted. Send a message to
continue. Messages the worker hadn't received are kept, and steers move to the
front of the queue. A Codex turn that had already replied finishes instead.

If the service loses contact with Codex mid-turn, it stops Codex and interrupts
the turn. On Windows and in WSL, a command that Claude Code started can keep
running if the service exits unexpectedly.

If your tasks are missing, check that the service uses the same
[data directory](configuration.md#environment-variables).

### Resolve uncertain messages and Codex crashes

These controls are in the Codex panel, for tasks that Codex works on:

- **Codex may already have received a message:** choose **Send again** or
  **Don’t resend**. Later messages wait for your choice.
- **Codex exited or didn't stop cleanly:** a command it started may still be
  running. Check for one, then choose **Retry turn**. Until then, the queue
  stays paused, and archiving the task keeps its worktree.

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
