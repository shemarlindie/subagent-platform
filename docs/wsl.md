# Run in WSL2 from Windows

The plugin can run its service and workers in a WSL2 distro while Codex and
Claude Code stay on Windows. By default, everything runs on Windows.

## Set up inside the distro

1. Install Node.js 24 or later and Git for Linux.
2. Install the CLIs you want to use, then run `claude auth login` and
   `codex login`. Windows sign-ins, settings and environment variables don't
   carry over.
3. For the Claude
   [Bash sandbox](configuration.md#if-the-claude-bash-sandbox-cannot-start),
   install `bubblewrap` and `socat`.

Your login shell must find `node`, `claude` and `codex`. WSL's defaults for
interop and drive mounting must stay on.

## Switch

1. Choose the distro in **Settings > Runtime > Runs in**. The plugin checks it
   first and explains anything missing.
2. Restart Codex and Claude Code.

Choose **Windows** in the same place to switch back, or before you switch to
another distro. Windows and each distro keep their own tasks, settings, sign-ins
and approved projects.

If the distro stops working and you can't open Settings, delete the
`runtime.json` that the error names, then restart both apps. By default:

```powershell
Remove-Item "$HOME\.local\share\subagent-platform\runtime.json"
```

## Projects and limits

- Use projects on Windows drives or inside the distro, where Git is faster.
  Folders in another distro or on a network share don't work.
- Worktrees made by Git for Windows don't open. Use the main checkout or a clone
  inside Linux. Running `git worktree prune` in Linux removes their records.
- Codex and Claude Code installed inside the distro can't use the plugin while
  the Windows apps use it there.
- `wsl --shutdown` and `wsl --terminate` interrupt running tasks. Send a message
  to continue them.
