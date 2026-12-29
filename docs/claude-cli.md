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

Claude checks for a claude.ai sign-in, API key, token or cloud provider such as
Bedrock after [project approval](configuration.md#claude-session-restrictions)
because the project can supply credentials. If prompted, sign in and choose
**Retry**. Claude may reject an invalid key only when the task starts.

## Which `claude` runs

The service uses `SUBAGENT_PLATFORM_CLAUDE_PATH` when it's set. Otherwise, it
runs the first `claude` on its own `PATH`, skipping relative entries. The
service doesn't start a shell to look it up, so aliases don't apply and its
`PATH` can differ from your terminal's.

Restart the service after changing its environment.
