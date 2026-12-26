# Configuration and permissions

Use this guide to change worker defaults and permissions, choose which folders
tasks can use, and configure the service.

Open **Manage → Settings** in the Claude Code pane or **Settings** in the Codex
panel header. Task defaults apply to new tasks. To raise a limit on an existing
task, see [Budgets](#budgets).

On Windows, **Runtime** chooses between Windows and a [WSL2 distro](wsl.md).

## Repository access

**Claude Code** defaults to the Git checkout you opened, or the folder itself
without Git. Starting a task there approves it. To work in another project, name
it in the same chat. If it needs approval, check the path in **Delegated Work**,
choose **Allow tasks**, then ask Claude to retry. Claude's **Add folder** and
workspace trust don't grant Subagent Platform access.

**Codex** uses approved projects. Starting a task approves the chat's Git
repository while **Automatically add chat projects** is on. To approve another
folder, or one without Git, use **Allow tasks here** in a chat or **Manage
projects… → Add project**.

Allowing tasks here grants platform access only. Each worker checks its own
[project settings](#session-restrictions) before startup. Tool calls still
follow the [worker's permissions](#worker-permissions).

Add a Git repository at its root. Its linked worktrees are approved with it. A
repository nested inside an approved one needs its own approval before you can
start a task there.

Worktrees need a Git repository with a commit. In other folders, a saved
worktree default falls back to the project folder. Without Git, edits that
commands make aren't recorded. See
[Recording limits](mcp-reference.md#recording-limits).

You can't approve these folders without Git: the filesystem root, your home
folder or anything above it, or any folder that contains or sits inside the
service's data directory. With the sandbox on, run `git init` yourself because
workers can't create `.git`.

On macOS, privacy controls can block the service from `~/Documents`, `~/Desktop`
and `~/Downloads`. The error says where to allow access. If it persists, move
the project elsewhere. Access in those folders hasn't been verified.

From a checkout, you can also manage approvals in a terminal. `approve-parent`
approves every Git root under a folder. If you open that parent folder in Claude
Code, name the repository you want to use.

```sh
node dist/projects-cli.js register /absolute/path/to/folder
node dist/projects-cli.js approve-parent /absolute/path/to/projects
node dist/projects-cli.js list
```

To revoke a folder set through `SUBAGENT_PLATFORM_ALLOWED_ROOTS`, remove it from
both the variable and [Manage projects](panel-guide.md#manage-projects).

## Worker permissions

| Choice           | Codex worker                                                                                         | Claude worker                                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Ask for approval | **Ask for approval** (`ask`) allows workspace edits and asks for additional access.                  | `default` asks before edits and other actions that need permission.                                              |
| Automatic review | **Approve for me** (`auto`) allows workspace edits. Codex reviews eligible requests for more access. | `auto` lets Claude Code's classifier decide.                                                                     |
| Limit edits      | **Read only** (`read-only`)                                                                          | `plan` allows inspection and asks before edits.                                                                  |
| Skip prompts     | **Full access** (`full-access`)                                                                      | `bypassPermissions` skips ordinary permission checks. [Session restrictions](#session-restrictions) still apply. |
| Other modes      |                                                                                                      | `acceptEdits` approves file edits. `dontAsk` denies anything that would prompt, and can block questions.         |

Codex starts at `ask` and Claude at `auto`. The **reviewer** and **researcher**
profiles use **Read only** in Codex and **Plan** in Claude. To change one task,
use `provider_options.codex.permission_profile` or
`provider_options.claude.permission_mode`.

**Approval decision maker** chooses who answers permission requests, you or the
parent agent. An agent can choose itself only when you allow it here. Some
requests always need you: Codex commands that require a human, and Claude calls
that Auto mode couldn't check.

A worktree keeps edits apart but doesn't limit what commands can reach. With
default settings, a Claude task that can write has your full Claude Code
capabilities. The Bash sandbox covers commands only. The model and its harness
run outside it.

## Budgets

Runtime limits work for both workers. Cost limits work only for Claude tasks,
because Codex doesn't report costs. Both are off at first. Turning a limit off
keeps its amount. While a saved cost limit is on, an agent has to set
`max_cost_usd` to `null` to start a Codex task.

Limits add up across a task's turns. When a task reaches one, raise or remove it
in the task, or have the parent agent send `budget` with `send_message`.

- You can only raise or remove a task's limit. A removed limit can't come back.
- Runtime includes time spent waiting for your input. A new limit applies from
  the next turn.
- Cost is checked after each response, so the last response can go over. Usage
  from interrupted turns may be missing.

## Models and task defaults

| Setting                | Path                          | Initial value                         |
| ---------------------- | ----------------------------- | ------------------------------------- |
| Provider               | `task.provider`               | Claude in Codex, Codex in Claude Code |
| Worker profile         | `task.worker_profile`         | `implementer`                         |
| Workspace strategy     | `task.workspace_strategy`     | `current_repo`                        |
| Worktree branch prefix | `task.worktree_branch_prefix` | `agent/`                              |

Each app saves its own default provider and profile models. If you turn off the
default provider, new tasks use the first one that's on.

Agents can read settings with `get_settings` and change `task` and `models`
defaults with `update_settings`. Only you can change permissions, approvals,
projects, custom instructions and provider settings.

### Provider selection

A task uses the first provider that one of these names:

1. The task's `provider`.
2. The task's model.
3. The profile's model, if its provider is on and the task has no model.
4. The default provider.

Write `codex:gpt-5.5` to name a model's provider. An untagged model in a task or
profile needs a unique match in the cached catalogs from outside the project.
Workers can reuse a model list across projects when their project settings are
off and the worker home is independent of the checkout. If there is no match or
several workers offer it, name the provider. A tag that conflicts with
`provider` is an error.

### Model and reasoning inheritance

Model and reasoning resolve separately, in this order:

| Scope    | Model                               | Reasoning                                      |
| -------- | ----------------------------------- | ---------------------------------------------- |
| Task     | `model`                             | `reasoning_effort`                             |
| Profile  | `models.profiles.<profile>.model`   | `models.profiles.<profile>.reasoning_effort`   |
| Provider | `models.providers.<provider>.model` | `models.providers.<provider>.reasoning_effort` |

A blank model or `default` reasoning inherits from the next row, and then from
the worker's own default. If a saved reasoning level isn't supported by the
model, the task uses the default. An explicit one is an error.

Claude models come from the installed CLI and the project's settings. You can
enter an ID that isn't listed, though its reasoning support may be unknown.

### Speed

Some models offer speeds faster than Standard, such as Fast, which cost more. A
task uses the first of these that applies:

1. The task's own `speed`. An agent sets it only when you ask for one.
2. The provider's default, `models.providers.<provider>.speed`.
3. Your Codex or Claude Code settings. Claude tasks read `fastMode` only when
   **Use Claude Code settings** is on.

On a Claude subscription, Fast is hidden when Claude Code reports that usage
credits are off.

### Custom instructions

Under **Settings → Worker profiles**, add up to 4,000 characters of instructions
to a profile. Workers receive them on every turn. They can't expand permissions
or sandbox access.

## Session restrictions

### Codex session restrictions

These `providers.codex` settings are on by default. Everything else follows your
Codex settings.

| Setting          | Effect                                                                |
| ---------------- | --------------------------------------------------------------------- |
| `project_config` | Loads trusted project configuration and eligible repository skills.   |
| `integrations`   | Loads user skills, MCP servers, apps, plugins and trusted hooks.      |
| `subagents`      | Allows child agents to run with the task’s workspace and permissions. |

With **Load project settings** on, **Trust folder and start** saves your choice
in the worker's Codex home. Other sessions using that home share it. Future
changes can run code. To change trust, use **Details** or
[Manage projects](panel-guide.md#manage-projects).

For a folder marked untrusted, choose **Open restricted** for each new group.
Codex keeps project configuration, hooks, MCP servers and command rules off.
Eligible repository skills can still influence what the worker does. Follow-ups
in the same scope keep the restricted opening.

Turning off **Load project settings** also disables repository skills, even in
trusted folders. **Use integrations** works separately. Personal hooks and
servers can run checkout files before the first model request. If that's
possible in an unapproved folder, review the restricted opening. Turning off
integrations can disable protective hooks.

- Codex goals, memories, app suggestions, and desktop browser and computer-use
  tools are off in tasks. Workers decline MCP sign-in requests.
- Codex inherits the service's environment, and commands follow your
  `shell_environment_policy`. If you set `CODEX_HOME`, use an absolute path so
  tasks, Settings and plan usage share one home.
- Every permission profile can write the system temp folder and the task's
  [visual staging folder](mcp-reference.md#worker-visuals). Codex therefore
  labels **Read only** as workspace-write, though it still can't write the
  project. If managed policy blocks the workspace profile, **Read only** can't
  show visuals.
- Tasks can appear in the Codex app's own list. Codex has no setting to hide
  them.

### Claude session restrictions

With **Use Claude Code settings** on, **Allow and start** lets Claude load user,
project and local settings for this checkout. Hooks can run code, and permission
rules can decide calls automatically. Approval covers future edits across your
chats and apps on this service. Claude's own workspace trust is separate, so a
folder you already trust can still ask.

**Also allow current and future project MCP servers** starts checked when both
switches are on. New servers and changed commands can run automatically. Clear
it to keep only platform MCP tools. This also excludes personal, plugin and
cloud servers. Approved hooks can still run.

Open **Settings → Providers → Claude → Project approvals** or follow the link in
**Details**. Select a checkout to change **Allow project MCP servers**. **Save**
applies the change across chats. **Discard** restores the saved value. Either
global switch can pause server access. Turning it back on restores only what you
approved.

Confirm **Revoke project settings** to remove both choices. The next task that
needs them asks again. Losing all platform access to the checkout also removes
both choices. Active turns may keep their previous access. **Stop now** can
interrupt them, but can't undo completed actions.

| Setting                | Default | Effect                                                                                                       |
| ---------------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| `sandbox`              | `false` | `true` requires Claude Code’s Bash sandbox. Otherwise your Claude Code settings and managed policy decide.   |
| `subagents`            | `true`  | `false` blocks child agents.                                                                                 |
| `claude_code_settings` | `true`  | `false` loads none of your user, project or local settings, or the MCP servers, hooks and rules they define. |
| `user_mcp`             | `true`  | `false` ignores MCP servers from your Claude Code configuration, including `.mcp.json` and plugins.          |

These are under `providers.claude`. The parent agent can turn the sandbox on for
one task. Only you can turn it off when the setting is on.

- Sandboxed commands follow Claude Code's permission rules. To let them run
  without a prompt, set `sandbox.autoAllowBashIfSandboxed: true` in Claude Code.
- To keep commands from connecting to task control sockets, turn on the sandbox,
  disallow unsandboxed commands and remove Unix socket grants from user and
  managed settings.
- Claude receives the service's environment except `PORT`, `OPENAI_*` and
  `SUBAGENT_PLATFORM_*`. `CLAUDE_CODE_ENTRYPOINT` is always `subagent-platform`.
- [Attachments](mcp-reference.md#attachments) and published
  [visuals](mcp-reference.md#worker-visuals) are read-only to Claude's file
  tools and to sandboxed commands. Unsandboxed scripts can still change them.

### If the Claude Bash sandbox cannot start

You can't turn the sandbox on when Claude Code reports that it can't sandbox
Bash on this worker. If it's already on, tasks can't start until you turn it
off. Follow [sandbox setup](https://code.claude.com/docs/en/sandbox-setup) for
your platform, then choose **Settings > About > Recheck version**.

On Linux, the sandbox uses bubblewrap, which needs unprivileged user namespaces.
Ubuntu 24.04 blocks them by default. If sandboxed Bash commands fail to run,
install `bubblewrap` and `socat`, then allow user namespaces, for example with
an AppArmor profile for `bwrap` or by setting
`kernel.apparmor_restrict_unprivileged_userns=0`. The second option applies to
every program on the computer.

## Managed policy

**Managed policy** in each worker's Settings section shows what your
organization restricts.

### Codex policy

Asking for a blocked permission profile fails. A saved **Ask for approval** or
**Approve for me** can fall back to **Read only** when policy allows reads but
blocks workspace writes. The task says so when that happens.

### Claude policy

Claude Code enforces managed settings even when `claude_code_settings` is off.
An API key on a custom `ANTHROPIC_BASE_URL` receives no policy from the admin
console.

| Policy                                                                                                                     | New tasks                                                                    | Panel                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `permissions.disableBypassPermissionsMode`, `disableAutoMode` or `permissions.disableAutoMode`                             | An explicit request fails. A saved mode falls back.                          | The mode stays visible and locked, with the reason.                                                                        |
| `model`, `effortLevel`                                                                                                     | Set the runtime defaults. Saved provider or profile choices take precedence. | **Inherit** and the composer show the applicable defaults.                                                                 |
| `modelSettings.<model>.effortLevel`                                                                                        | Sets the default reasoning for that model when no reasoning is saved.        | **Inherit** shows the level for that model.                                                                                |
| `maxEffortLevel`, `modelSettings.<model>.maxEffortLevel`                                                                   | An explicit level above the cap fails. Claude lowers a saved level.          | Higher levels are locked. A warning marks a saved level above the cap. Chat and run settings show the level used.          |
| `availableModels`                                                                                                          | An explicit model outside the list fails. A saved one runs as Default.       | Menus list allowed models. A typed ID outside the list shows an error.                                                     |
| `deniedModels`                                                                                                             | Claude Code switches models.                                                 | Chat and run settings show the model used.                                                                                 |
| `permissions.denyInsteadOfPrompting`                                                                                       | Claude denies calls that need approval and cannot ask questions.             | The approval decision maker shows a warning.                                                                               |
| Hooks, permission rules, file access, sandbox, MCP servers, `claudeMd`, `alwaysThinkingEnabled: false` and `fallbackModel` | Claude Code enforces these settings.                                         | **Managed policy** summarizes restrictions without exposing rules or instructions. **Also set** lists other relevant keys. |

Policy is checked before every turn, so a running task can fall back to the
default model with a note. A mode that looks allowed can also fall back, and the
conversation then says so. If an older ID of an allowed model is refused, use
its alias.

## Copy settings between computers

Under **Settings → Import and export**, export a file or copy the JSON, then
paste it into **Paste copied settings** on the other computer. If your app can't
download files, the export goes to your home folder on the computer running the
service.

An export covers the app you made it in, so export and import in each. It can
change permissions. Import lists anything it skipped, such as unknown settings.
Approve projects and Claude project settings separately on each computer.

If the export came from a newer version, update the plugin first. See
[Settings transfer](mcp-reference.md#settings-transfer) for supported formats.

## Environment variables

These configure the service. The plugin reads them from its MCP environment, or
from the distro's login shell in [WSL2](wsl.md).
[A checkout](development.md#setup) can load them from `.env`. Give every client
the same values.

| Variable                          | Default                                | Meaning                                                                                                                                   |
| --------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `SUBAGENT_PLATFORM_DATA`          | `~/.local/share/subagent-platform`     | Database, approved roots, worktrees, logs, service lease and token. A relative path resolves from the command's working directory.        |
| `SUBAGENT_PLATFORM_ALLOWED_ROOTS` | `[]`                                   | JSON array of parent directories to approve at startup. See [Repository access](#repository-access) for revoking them.                    |
| `SUBAGENT_PLATFORM_URL`           | Discovered service or port 17317       | Plain loopback HTTP origin for the stdio proxy, without `/mcp`. An explicit URL requires a running service.                               |
| `SUBAGENT_PLATFORM_CONCURRENCY`   | `3`                                    | Maximum active tasks, 1 to 20.                                                                                                            |
| `SUBAGENT_PLATFORM_TOKEN`         | Generated locally                      | Admin token override, at least 32 characters.                                                                                             |
| `SUBAGENT_PLATFORM_LOG_LEVEL`     | `info`                                 | Minimum service log level: `debug`, `info`, `warn` or `error`. Invalid values prevent startup. See [Logging and diagnostics](logging.md). |
| `SUBAGENT_PLATFORM_CLAUDE_PATH`   | First `claude` on the service's `PATH` | Absolute path to the Claude Code executable. See [Claude Code CLI](claude-cli.md#which-claude-runs).                                      |
| `SUBAGENT_PLATFORM_FULL_EVENTS`   | Unset                                  | Set to `1` to keep the workers' original responses and file contents, for diagnostics and fixture recording.                              |
| `SUBAGENT_PLATFORM_IDLE_GRACE_MS` | `15000`                                | For tests. Milliseconds a plugin service waits unused before it exits.                                                                    |
| `PORT`                            | `17317`                                | Service listener port, on loopback by default.                                                                                            |
| `SUBAGENT_PLATFORM_ORIGIN`        | `http://127.0.0.1:<PORT>`              | Standalone origin and CORS allowlist.                                                                                                     |

The plugins and a checkout share the default data directory.

### Service address

The plugin uses port 17317. If another program holds it, the plugin chooses a
free port and saves the address as `origin` in `<data-directory>/service.json`.

Setting `PORT`, `SUBAGENT_PLATFORM_ORIGIN` or `SUBAGENT_PLATFORM_URL` fixes the
address and turns that off. If the address is taken, choose a free port or
remove the override.

### Admin token

Anyone with the admin token can start workers that edit files and run commands.
Don't paste it into a chat or commit it, and treat any client that has it as a
trusted administrator.

The service creates `<data-directory>/admin-token` and keeps it across restarts.
`SUBAGENT_PLATFORM_TOKEN` replaces it, and clients then need the same value. The
standalone console exchanges the token for a session cookie that lasts up to an
hour or until the service restarts.

Only your account can read the token and data directory. On Windows, that covers
only a new NTFS directory, so restrict an existing one yourself.

The plugin checks that it reached the real service before it sends the token.
The [panel dev host](development.md#panel-dev-host) doesn't, so don't run it on
a computer you share.

### Legacy names

Subagent Extension for Codex used other names:

- The service ignores variables that start with `SUBAGENT_EXTENSION_FOR_CODEX_`.
  [Rename them](../MIGRATING.md).
- The service keeps using `~/.local/share/subagent-extension-for-codex` when
  `~/.local/share/subagent-platform` doesn't exist. Leave it where it is,
  because Git and the database store worktree paths.
