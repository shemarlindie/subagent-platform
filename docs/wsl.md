# Run in WSL2 from Windows

On Windows, the plugin can run its service and workers in a WSL2 distro while
Codex and Claude Code stay on Windows. Both apps then share that service. Native
Windows is the default.

## Set up the distro

Inside the distro:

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

Choose **Windows** in the same place to switch back. Windows and each distro
keep their own tasks, settings, sign-ins and approved projects, and tasks don't
move between them.

If the distro stops working, the plugin reports why and doesn't start on Windows
instead. When you can't open Settings, delete `runtime.json` in the Windows data
directory, then restart both apps.

```powershell
Remove-Item "$HOME\.local\share\subagent-platform\runtime.json"
```

## Projects and limits

- Projects work from Windows drives and from inside the distro. Paste either a
  Windows path or a Linux path. Projects inside Linux are usually faster.
- Folders in another distro or on a network share don't work.
- A worktree that Git for Windows created can't be opened. Use the main checkout
  or a clone inside Linux.
- Don't run `git worktree prune` in Linux on a repository with worktrees made on
  Windows. It removes their records.
- `wsl --shutdown` and `wsl --terminate` interrupt running tasks. Send a message
  to continue them.

The service exits as it does elsewhere, and WSL then stops the distro if nothing
else uses it.
