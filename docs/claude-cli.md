# Claude worker

Claude tasks run the Claude Code CLI you already have, with your sign-in and
settings. Install Claude Code 2.1.352 or later from the
[setup guide](https://code.claude.com/docs/en/setup). Prereleases aren't
supported.

If a task won't start, open **Settings → About**. It shows which `claude` the
service found, its version and any problem, with an upgrade command for most
installs. After a fix, choose **Recheck version**.

| Problem                             | Fix                                                                                                                    |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Not found on the service's `PATH`   | Install Claude Code, add its folder to that `PATH`, or set `SUBAGENT_PLATFORM_CLAUDE_PATH`.                            |
| Older than the supported range      | Update it with the step the message names.                                                                             |
| Could not be run                    | Reinstall Claude Code, or point the override at a working copy.                                                        |
| `SUBAGENT_PLATFORM_CLAUDE_PATH` ... | Set it to an absolute path that exists, or unset it.                                                                   |
| Signed out, expired or ending soon  | Run `claude auth login`. The panel warns you 10 days ahead.                                                            |
| Claude Code refused to start        | Follow the message, which comes from Claude Code. [Managed policy](configuration.md#managed-policy) is a common cause. |

## Sign-in

In a project, a new task can't start when Claude Code reports no claude.ai
sign-in, API key, token or cloud provider such as Bedrock. The project's own
settings can supply any of these, so the panel doesn't report Claude as signed
out until you choose a project. A revoked sign-in or a wrong key still fails
when the task starts.

## Which `claude` runs

The service uses `SUBAGENT_PLATFORM_CLAUDE_PATH` when it's set. Otherwise, it
runs the first `claude` on its own `PATH`, skipping relative entries. Shell
aliases and a `PATH` set in `.zshrc` don't apply, so it can differ from the one
in your terminal.

Restart the service after changing its environment.
