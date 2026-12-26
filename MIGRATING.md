# Migration guide

## Switch to Subagent Platform for Codex

Subagent Extension for Codex is now Subagent Platform. The service defaults to
`~/.local/share/subagent-platform` and no longer looks for the old folder.

If your tasks and settings are in `~/.local/share/subagent-extension-for-codex`,
leave the folder in place. Git and the database store worktree paths. Set
[`SUBAGENT_PLATFORM_DATA`](docs/configuration.md#environment-variables) to the
folder's absolute path in `~/.codex/.env` (or `$CODEX_HOME/.env`). Use your own
path in place of this example.

```dotenv
SUBAGENT_PLATFORM_DATA='/Users/alex/.local/share/subagent-extension-for-codex'
```

Keep other service settings, especially the admin token, out of Codex's `.env`.
Codex workers can read that file. If you also use Claude Code, set
`SUBAGENT_PLATFORM_DATA` to the same path in its environment.

If you already switched plugins and your tasks disappeared, restart your apps
after setting the path. The service uses the folder you chose even if the new
folder exists. It doesn't merge their contents.

Rename any `SUBAGENT_EXTENSION_FOR_CODEX_` variables to start with
`SUBAGENT_PLATFORM_`. Remove the old names. Workers can inherit them, including
an old admin token.

### Replace the old plugin

1. In Delegated Work, let running tasks finish and send or copy any unsent
   messages. Unsent messages don't carry over.
2. Update the marketplace and install the new plugin.

   ```sh
   codex plugin marketplace upgrade shemarlindie
   codex plugin add subagent-platform@shemarlindie
   ```

3. Uninstall the old plugin. Otherwise, Codex workers can load it and delegate
   again.

   ```sh
   codex plugin remove subagent-extension-for-codex@shemarlindie
   ```

4. Restart Codex, then open Delegated Work and check your tasks and settings.
