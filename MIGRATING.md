# Migration guide

## Switch to Subagent Platform for Codex

If you used Subagent Extension for Codex, your tasks and settings may be in
`~/.local/share/subagent-extension-for-codex`. Subagent Platform defaults to
`~/.local/share/subagent-platform` and no longer looks for the old folder.

Leave the old folder in place. Git and the database store worktree paths. To
keep using that folder, put its absolute path in `~/.codex/.env` (or
`$CODEX_HOME/.env`). Replace the example path with your own.

```dotenv
SUBAGENT_PLATFORM_DATA='/Users/alex/.local/share/subagent-extension-for-codex'
```

If you also use Claude Code, set
[`SUBAGENT_PLATFORM_DATA`](docs/configuration.md#environment-variables) to the
same path in its environment. The service uses the chosen folder without merging
it with the default one.

Keep secrets out of Codex's `.env`. Codex workers can read it. Rename any
`SUBAGENT_EXTENSION_FOR_CODEX_` variables to start with `SUBAGENT_PLATFORM_` and
remove the old names. Workers can inherit old variables, including an admin
token.

If you already switched plugins, restart your apps to load the old folder.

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

4. Restart your apps, then open Delegated Work and check your tasks and
   settings.
