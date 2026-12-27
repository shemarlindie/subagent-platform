# Migration guide

## Switch to Subagent Platform for Codex

Subagent Platform now defaults to `~/.local/share/subagent-platform`. If your
tasks are missing after an upgrade, they may still be in
`~/.local/share/subagent-extension-for-codex`. The service no longer checks that
folder automatically.

You can [move your data](#migrate-your-data-folder) or
[keep using the old folder](#keep-using-the-old-folder). If you still use
Subagent Extension for Codex, choose a folder before you
[switch plugins](#switch-plugins).

Rename any `SUBAGENT_EXTENSION_FOR_CODEX_` variables to start with
`SUBAGENT_PLATFORM_` and remove the old names. Workers can inherit old
variables, including an admin token.

### Migrate your data folder

Git and the database store worktree paths, so don't just rename the folder. Copy
this prompt into your coding agent:

```text
Help me migrate my Subagent Platform data. Read MIGRATING.md at
https://github.com/shemarlindie/subagent-platform and check the source for
my installed version if needed.

Check the active folder, any overrides and both data folders. My data may
still be in ~/.local/share/subagent-extension-for-codex even if the app now
opens ~/.local/share/subagent-platform. Stop if the old folder is missing or
both paths point to the same folder. If both contain data or you're unsure
which to use, ask me. Only proceed if I want to migrate the old data. Never
overwrite or merge data.

Wait for tasks to finish. Have me close all apps using the plugin so they
can't restart the service. If that would close this chat, first give me all
the migration steps to run in a separate terminal after I close the apps.

Confirm the service has exited. Create and verify a full backup. If the new
folder exists, move it aside first. Move the old folder into place at
~/.local/share/subagent-platform. Preserve tasks, settings,
attachments, worker sessions and uncommitted changes. Update worktree paths
in the database and repair Git links. Check for old plugin installs and update
settings that point to the old folder without exposing secrets. After I reopen
the app, verify my tasks, settings and worktrees. Keep the backup.
```

### Keep using the old folder

Put the old folder's absolute path in `~/.codex/.env` (or `$CODEX_HOME/.env`).
Replace the example path with your own. Keep secrets out of this file because
Codex workers can read it.

```dotenv
SUBAGENT_PLATFORM_DATA='/Users/alex/.local/share/subagent-extension-for-codex'
```

If you also use Claude Code, set
[`SUBAGENT_PLATFORM_DATA`](docs/configuration.md#environment-variables) to the
same path in its environment. The service uses the chosen folder without merging
it with the default one.

If you already switched plugins, restart your apps to load the old folder.

### Switch plugins

Before switching,
[check your data folder and environment variables](#switch-to-subagent-platform-for-codex).

1. In Delegated Work, let running tasks finish and send or copy any unsent
   messages. Unsent messages don't carry over.
2. Update the marketplace and install the new plugin.

   ```sh
   codex plugin marketplace upgrade shemarlindie
   codex plugin add subagent-platform@shemarlindie
   ```

3. Uninstall only Subagent Extension for Codex. Otherwise, Codex workers can
   load it and delegate again.

   ```sh
   codex plugin remove subagent-extension-for-codex@shemarlindie
   ```

4. Restart your apps, then open Delegated Work and check your tasks and
   settings.
