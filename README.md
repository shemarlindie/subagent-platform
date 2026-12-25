<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-banner-light.svg">
    <img src="docs/assets/readme-banner-fallback.svg" width="381" alt="Subagent Platform for Codex and Claude Code">
  </picture>
</p>

<p align="center">
  <a href="#install">Install</a> &ensp;·&ensp;
  <a href="#start-a-task">Start a task</a> &ensp;·&ensp;
  <a href="#documentation">Documentation</a> &ensp;·&ensp;
  Videos: <a href="https://github.com/user-attachments/assets/e132803e-ac93-4c83-84e1-1f7502d73ce0">Claude Code</a>, <a href="https://github.com/user-attachments/assets/a67d1ef6-e202-4fbe-b55c-4b9cdb61750a">Codex</a>
</p>

<p align="center">
  <a href="https://github.com/shemarlindie/subagent-platform/actions/workflows/ci.yml"><img src="https://github.com/shemarlindie/subagent-platform/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/status-early%20release-orange" alt="Status: early release">
</p>

> _Prompt: Chat, build something that lets Claude keep you in line._

Let Claude and Codex work together. Ask either one to bring in the other, and
they'll talk to each other while they work. You can follow along, step in and
review the changes in the Delegated Work panel.

Claude runs through the
[Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) and the
Claude Code harness, and Codex runs through its local CLI.

<details open>
<summary><b>In Claude Code</b></summary>
<br>
<picture>
  <source media="(prefers-color-scheme: light)" srcset="https://github.com/user-attachments/assets/508a98b6-5362-4a5f-9036-92b6987f7920">
  <img width="1440" alt="Claude hands a flaky test to Codex, answers its question and checks the fix, with the task open in the Delegated Work panel" src="https://github.com/user-attachments/assets/81674d05-f6f6-4a94-abc9-090d59443bd8">
</picture>
</details>

<details>
<summary><b>In Codex</b></summary>
<br>
<picture>
  <source media="(prefers-color-scheme: light)" srcset="https://github.com/user-attachments/assets/5d3b8742-36f9-4567-bab9-15c01410978b">
  <img width="1440" alt="Codex asks Claude for a review and one more check, then fixes what Claude finds, with the task open in the Delegated Work panel" src="https://github.com/user-attachments/assets/1e6be795-382b-43be-9404-6008a4eedf8e">
</picture>
</details>

## Install

You need:

- Git and Node.js 24 or later with npm
- [Claude Code](https://code.claude.com/docs/en/setup) 2.1.352 or later, signed
  in with your
  [subscription](https://code.claude.com/docs/en/legal-and-compliance#usage-policy)
  or an API key
- [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) 0.172.0 or later, signed
  in

[Windows support](docs/codex-cli.md#windows) is experimental. You can also
[run the service and workers in WSL2](docs/wsl.md).

Install the plugin in either app, or both, then restart the app.

### Claude Code

```sh
claude plugin marketplace add shemarlindie/subagent-platform
claude plugin install subagent-platform@shemarlindie
```

### Codex

```sh
codex plugin marketplace add shemarlindie/subagent-platform
codex plugin add subagent-platform@shemarlindie
```

Moving from Subagent Extension for Codex? Follow the
[migration guide](MIGRATING.md#switch-to-subagent-platform-for-codex) instead.

## Start a task

Ask in a chat:

- **Claude Code:** _"Have Codex review my uncommitted changes."_
- **Codex:** _"Ask Claude to find out why the login test is flaky."_

By default, workers use your current checkout. To keep their edits separate, ask
for a worktree.

To open the Delegated Work panel:

- **Claude Code:** Enter `/delegated-work`.
- **Codex desktop app:** Ask Codex to open it, or select **Delegated Work** in
  the sidebar.

## Update

**Claude Code:** Turn on auto-update for `shemarlindie` under **Marketplaces**
in `/plugin`, or run these and restart:

```sh
claude plugin marketplace update shemarlindie
claude plugin update subagent-platform@shemarlindie
```

**Codex:** Updates install when Codex starts, unless you
[pin a version](docs/task-continuation.md#pin-a-version-in-codex). To update
now:

```sh
codex plugin marketplace upgrade shemarlindie
```

## Uninstall

**Claude Code:**

```sh
claude plugin uninstall subagent-platform@shemarlindie
claude plugin marketplace remove shemarlindie
```

**Codex:**

```sh
codex plugin remove subagent-platform@shemarlindie
codex plugin marketplace remove shemarlindie
```

Uninstalling keeps your tasks, settings and worktrees. To remove them, see
[Delete service data](docs/task-continuation.md#delete-service-data).

## Troubleshooting

| Symptom                                                        | Fix                                                                                                                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `needs Node.js 24 or later` in the MCP log                     | Make Node.js 24 or later the first `node` on the `PATH` your app starts with.                                                                                       |
| Tools report the service is unavailable                        | Read the [service logs](docs/logging.md#diagnose-a-problem), starting with `service.jsonl` and `service.log` in `~/.local/share/subagent-platform`.                 |
| `A different Subagent Platform service … is running`           | Stop the other service and try again.                                                                                                                               |
| `Port … is already in use`                                     | Choose a free port or remove the address override. See [Service address](docs/configuration.md#service-address).                                                    |
| Worker tasks can't start                                       | Check the worker’s readiness in Settings → About. See [Claude worker](docs/claude-cli.md) or [Codex worker](docs/codex-cli.md).                                     |
| Panel shows **Updating…** or **Reconnecting…** after an update | Running turns have up to 10 minutes to finish before they're interrupted. See [Updates and service handoff](docs/task-continuation.md#updates-and-service-handoff). |

## Documentation

| Topic                                                | Guide                                          |
| ---------------------------------------------------- | ---------------------------------------------- |
| Follow, answer and review tasks                      | [Panel guide](docs/panel-guide.md)             |
| Configure permissions, budgets and repository access | [Configuration](docs/configuration.md)         |
| Continue, recover or back up tasks                   | [Task continuation](docs/task-continuation.md) |
| Set up or fix the Claude worker                      | [Claude worker](docs/claude-cli.md)            |
| Set up or fix the Codex worker                       | [Codex worker](docs/codex-cli.md)              |
| Run in WSL2 from Windows                             | [WSL2](docs/wsl.md)                            |
| Diagnose errors, sign-in or performance              | [Logging and diagnostics](docs/logging.md)     |

To work on the code, start with [Contributing](CONTRIBUTING.md) and
[What to read](AGENTS.md#what-to-read).

## License

MIT. See [LICENSE](LICENSE).
