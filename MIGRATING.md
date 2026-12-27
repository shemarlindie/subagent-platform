# Migration guide

## Switch to Subagent Platform for Codex

Subagent Extension for Codex is now Subagent Platform. If you still use the old
plugin, [switch plugins](#switch-plugins) first.

### Migrate your data folder

Subagent Platform uses the new folder if it exists and never merges the two. A
future update will stop checking the old folder by default. Git and the database
store worktree paths, so don't just rename the folder. Copy this prompt into
your coding agent:

```text
Help me migrate my Subagent Platform data. Read MIGRATING.md at
https://github.com/shemarlindie/subagent-platform and check the source for
my installed version if needed.

Check the active data folder and any overrides. If both folders contain data
or the paths are unclear, stop and ask me. Never overwrite or merge data.
Only migrate if I'm still using ~/.local/share/subagent-extension-for-codex.

Wait for tasks to finish. Have me close all apps using the plugin so they
can't restart the service. If that would close this chat, first give me all
the migration steps to run in a separate terminal after I close the apps.

Confirm the service has exited. Create and verify a full backup before moving
the folder to ~/.local/share/subagent-platform. Preserve tasks, settings,
attachments, worker sessions and uncommitted changes. Update worktree paths
in the database and repair Git links. Check for old plugin installs and update
settings that point to the old folder without exposing secrets. After I reopen
the app, verify my tasks, settings and worktrees. Keep the backup.
```

### Switch plugins

1. In Delegated Work, let running tasks finish, and send or copy any unsent
   messages. Unsent messages don't carry over.
2. If you set environment variables that start with
   `SUBAGENT_EXTENSION_FOR_CODEX_`, rename them to start with
   `SUBAGENT_PLATFORM_`. The new plugin ignores the old names.
3. Update the marketplace and install the new plugin:

   ```sh
   codex plugin marketplace upgrade shemarlindie
   codex plugin add subagent-platform@shemarlindie
   ```

4. Uninstall only Subagent Extension for Codex:

   ```sh
   codex plugin remove subagent-extension-for-codex@shemarlindie
   ```

5. Restart Codex, then open Delegated Work and check your tasks.

If the new plugin reports that its port is already in use, the old plugin's
service is still running. It exits about 15 seconds after Codex closes and its
tasks finish. Make sure you uninstalled the old plugin and restarted Codex, then
open Delegated Work again.
