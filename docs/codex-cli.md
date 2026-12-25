# Codex worker

Codex tasks run the Codex CLI you already have, with your sign-in and settings.
[Install Codex CLI](https://learn.chatgpt.com/docs/codex/cli) 0.172.0 or later
and run `codex login`, unless your Codex settings choose a model provider that
needs no OpenAI sign-in. It works on macOS, Linux and Windows (experimental), on
x64 and ARM64.

Codex is the default worker in Claude Code. In Codex, ask for it by name or pick
a Codex model in the task form.

If a task won't start, open **Settings → About**. It shows the CLI's path,
version and sign-in, with an upgrade command for most installs. The service runs
the first `codex` on its own `PATH`, which can differ from your terminal's.

## Windows

Install Codex with WinGet or globally with npm, and restart the service after
changing `PATH`. The worker requests
[MXC](https://developers.openai.com/codex/windows/) when available unless your
settings or managed policy select a sandbox.

**Settings > Codex** and the new task form warn when no sandbox is set up. Every
command then needs approval and runs without a sandbox, and **Read only** can't
run any. **Full access** isn't affected.

**Set up sandbox** runs Codex's own setup and asks for administrator access. It
adds sandbox accounts and network rules to the PC. If that fails, **Continue
without administrator access** offers Codex's `unelevated` sandbox, which can't
fully block internet access. Managed policy can limit both. Setup saves
`windows.sandbox` in your Codex settings, and the worker then stops requesting
MXC. To undo it, run `codex sandbox uninstall` as an administrator and remove
that setting.
