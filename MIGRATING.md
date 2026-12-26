# Migration guide

## Switch to Subagent Platform for Codex

Subagent Extension for Codex is now Subagent Platform. The service defaults to
`~/.local/share/subagent-platform` and no longer looks for the old folder.

1. In Delegated Work, let running tasks finish and send or copy any unsent
   messages. Unsent messages don't carry over.
2. Rename any `SUBAGENT_EXTENSION_FOR_CODEX_` variables to start with
   `SUBAGENT_PLATFORM_`. Remove the old names. Workers can inherit them,
   including an old admin token.
3. If your tasks and settings are in
   `~/.local/share/subagent-extension-for-codex`, set
   [`SUBAGENT_PLATFORM_DATA`](docs/configuration.md#environment-variables) to
   that folder's absolute path in each client's environment before starting the
   new plugin. Leave the folder in place because Git and the database store
   worktree paths. The service doesn't merge folders.
4. Update the marketplace and install the new plugin:

   ```sh
   codex plugin marketplace upgrade shemarlindie
   codex plugin add subagent-platform@shemarlindie
   ```

5. Uninstall the old plugin. The panel no longer warns about duplicate installs,
   and Codex workers can load the old plugin and delegate again.

   ```sh
   codex plugin remove subagent-extension-for-codex@shemarlindie
   ```

6. Restart Codex, then open Delegated Work and check your tasks and settings.
