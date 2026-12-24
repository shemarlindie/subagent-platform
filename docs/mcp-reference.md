# MCP reference

Both plugins expose task tools through stdio. The Codex proxy and authenticated
HTTP `/mcp` endpoint also serve the Delegated Work MCP App. Claude Code's
[native pane](host-capabilities.md#claude-code) uses a private
[`panel_call` tool](architecture.md#runtime-boundaries) for panel actions.

The HTTP endpoint uses the MCP 2.0 server SDK for protocol revision
`2026-07-28`, including `server/discover`, tools, resources and stateless
connections. Use tool discovery for current input schemas.

- [Host capabilities](host-capabilities.md) covers host context, entrypoints,
  mentions and verification gaps.
- [Configuration](configuration.md) covers settings and repository access.

## Task tools

To delegate a task:

1. In Claude Code, `start_task` uses the
   [session project](host-capabilities.md#claude-code-session-project) by
   default. In Codex, pass the absolute `repository` path from
   `get_current_project` or `list_projects`. Skip `missing` checkouts and follow
   `next_step` for [approval](configuration.md#repository-access).
2. Call `list_workers` with the repository when known. Check `policy` for
   [managed limits](configuration.md#managed-policy) before starting the task.
3. Read replies with `list_messages`, which supports long polling. Read recorded
   edits with `get_changes`, using `scope: "turn"` for the latest turn. Use
   `list_tasks` for summaries and `get_task` for a task's full state.
4. Continue with `send_message`. Inspect pending input before answering it with
   `submit_input` and its request ID. A supported command, such as `/compact`,
   runs in its own turn. See
   [Steering, queues and budgets](panel-guide.md#steering-queues-and-budgets).

For linked worktrees, `project` identifies the main checkout, `inherited`
indicates approval through it and `checkout_branch` names the current branch
when known.

`list_workers` caches model lists, including partial results and failures, for
five minutes. Set `catalog` to `refresh` to retry now or `omit` for readiness
only. Each folder has its own list, which follows its settings.

Start `description` with a short title line and a blank line, then the full
worker request. The task title is the first sentence of that line, cut to 120
characters. The service names worktree branches and folders from the title.

Omit [`workspace_strategy`](task-continuation.md#start-a-task) to use the saved
default, initially `current_repo`. Follow-up turns keep the conversation scope
and workspace.

Set per-task permissions under `provider_options.codex` or
`provider_options.claude`. Claude also accepts `sandbox: true` to sandbox Bash
for one task. Only you can turn off a sandbox enabled in settings. See
[Worker permissions](configuration.md#worker-permissions) and
[Session restrictions](configuration.md#session-restrictions).

### Worker plans

A worker can show a plan for its current turn. `get_task` returns it as `plan`,
with each step's `content` and `status`. `list_tasks` summaries and
`list_messages` add `plan: { done, total, current?, stale? }`, where `stale`
means a message reached the worker after its latest plan update. A plan update
doesn't end a `list_messages` wait.

### Worker wrap-ups

`list_messages` and `get_message` return a reply's `wrap_up` with a `recap` and
an `ask` with `actions` when the next move waits on someone. Each action is a
`{ label }`, which the panel shows as a button that sends it. `blocked` means
the worker can't go on until someone answers. `list_tasks` summaries include
`reply.recap` and, when set, `reply.ask` and `reply.blocked`. If you started the
turn with `send_message`, answer the `ask`. Ask the user only when the decision
is theirs.

### Worker visuals

A worker writes an HTML, SVG, PNG or JPEG file in its task's `visuals/staging`
folder and passes its path to `show_visual`. The service copies the file to
`<data>/tasks/<task id>/visuals/published`, which workers can't change.

`list_messages` returns each visual as a `visual` message. Its text contains the
visual's number and title, and `path` is the published file, which you can read.
An updated visual arrives as a new message with the same ID.

### Attachments

`attachments` gives the worker up to 20 artifacts it can't find itself.
`start_task` takes them for the request, and `send_message` and
`app_send_message` for a follow-up. The service snapshots them when it accepts
the message, even one that waits, and deletes the snapshots with the task. A
slash command can't carry attachments. See
[Session restrictions](configuration.md#session-restrictions) for worker access
rules.

Every attachment needs a one-sentence `summary` of at most 200 characters.
Optionally, specify `title` (up to 60 characters) to replace the generated
label.

| Kind   | Shape                                                               | Content                                                                            | Generated title                                       |
| ------ | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Inline | `{ source: "inline", summary, format, text, title?, path? }`        | `text`, at most 8,000 characters                                                   | The file name of `path`, otherwise "Note"             |
| Diff   | `{ source: "diff", summary, title?, paths? }`                       | The project's uncommitted changes against `HEAD`, untracked regular files included | "Uncommitted changes", or the path when it's one file |
| File   | `{ source: "file", path, summary, title?, start_line?, end_line? }` | The file, or lines `start_line` to `end_line`                                      | The file name, plus the line range when there is one  |

Use references for project content and inline attachments for short material
that exists only in the chat, such as decisions or another task's result.

- Inline `format` is `diff`, `code`, `markdown` or `text`. Its `path` is only a
  label that picks highlighting.
- References resolve from the task's approved project folder, also for worktree
  tasks. A path must stay inside the folder after symlinks resolve, and outside
  `.git`. `paths` takes up to 50 literal paths of at most 1,024 characters.
- A diff fails in a folder without Git, in a repository with no commits, and
  when there are no changes. Tracked changes show as `git diff HEAD` shows them,
  with Git's built-in line-ending and encoding conversions, so a change to line
  endings alone may not show. External diff, textconv and clean filter commands
  never run. Untracked regular files show their checkout bytes, and untracked
  symlinks are left out. It shows submodule commit changes and skips changes
  inside submodule working trees. Binary changes fail and name the file, so
  `paths` can leave it out.
- File references take any regular file. Images and documents keep their type,
  other binary files are stored as `application/octet-stream`, and a line range
  needs a text file. Path checks are best-effort and do not provide filesystem
  isolation.
- Attachments can total up to 50 MiB per message. Errors name the attachment and
  suggest `paths` or a line range.

The panel also accepts [local files](panel-guide.md#chat-tab) with a user
request or follow-up.

### Waiting message limit

A task holds at most 10 waiting messages, counting queued messages and pending
steers. While a turn runs, a steer or queued send fails at the limit for both
the user and the parent agent. Interrupts and sends to an idle task start a turn
with their message, so the limit doesn't apply to them.

### Retrying message sends

`send_message` and `app_send_message` accept an optional `request_id`. Use a
unique ID for each intended message. When a response is uncertain, retry with
the same ID, task, sender, text, delivery and budget.

- The service coalesces concurrent requests and saves a receipt with the
  accepted message. A retry returns the original message ID and accepted state,
  with the task's current status.
- Reusing an ID with different content fails.
- Receipts survive service restart and last until the task is deleted.
- A receipt confirms acceptance. It says nothing about worker consumption or
  turn completion.

A timeout does not cancel server work. An interrupting send can be accepted
before its turn finishes shutting down, and retrying it confirms the message
without interrupting again. Repository approval and ownership checks still apply
to new messages.

When the service confirms that a failed send has no receipt, HTTP errors include
`send_rejected: true` and MCP tool errors include `_meta.send_rejected: true`.
Discard the request ID only for that explicit rejection. Other errors can occur
after acceptance, so retry them with the original ID.

## Recorded changes

`get_changes` reads the task's recorded net edits for `scope: "task"` (the
default) or `scope: "turn"` (the latest turn). Both workspace strategies and the
panel use the same stored diffs. Committing files, removing a worktree or
deleting its branch leaves a recorded diff unchanged.

- Every page lists all files, sorted by path. Diff pages split between whole
  files.
- Each file has `source: "tool" | "command"`, `incomplete`, and a status of
  `added`, `modified` or `deleted`.
- An incomplete file has no diff. It counts as a file but adds no lines to the
  totals.
- When a command changed files it could not name, the response says some command
  changes were not recorded.
- A reverted file, or one created and deleted in the same scope, drops out
  unless it is incomplete.

`get_changed_file` reads a file as it is now, from the task worktree or approved
checkout, so later edits by others can appear. It reads only paths recorded in
the task or latest-turn scope. A missing file returns `deleted`, and a removed
worktree returns `unavailable`. Images return base64 content and other binary
files return their size.

`app_get_change_counts` reads totals from the same stored diffs. The panel's
Changes tab reads the file list with `app_get_change_list` and each file's diff
with `app_get_file_change` when the file opens. A file read returns
`stale: true` once the recorded edits no longer match the list's revision.

### Recording limits

- Codex records native patches in Git repositories and plain folders. A rename
  marks both paths incomplete. A shell command with unknown effects marks
  changes incomplete without naming a file.
- Claude's edit tools and Bash commands are recorded. File-writing MCP tools and
  processes a command leaves running are not.
- In Claude, some Git checkout commands, such as `git restore file.txt`, report
  that changes were not recorded, without file diffs. Other Git commands can
  return precise diffs or no edit data. Read-only commands with no edit data
  create no warning.
- In a folder without Git, Claude Code reports no Bash edit data, so any command
  sets `unrecorded_commands`, even one that only read files. `Write` and `Edit`
  are still recorded. A Git repository without commits records both.
- An `Edit` to an existing empty file appears as an added file.
- Claude renames appear as a deletion and an addition.

## App and user authority

Tools starting with `app_` are app-only. MCP hosts must hide them from the
model. Authenticated raw service clients are trusted administrators.

Model-visible tools may read settings and change ordinary defaults.
`get_settings` marks user-only setting groups with `userOnly: true` in its
schema. App-only tools carry user authority:

| Tool                                                                      | User authority                                                        |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `app_start_task`                                                          | Task overrides and first-use folder trust                             |
| `app_submit_input`                                                        | Answers to permissions routed to the user                             |
| `app_update_settings`, `app_import_settings`                              | Sensitive settings                                                    |
| `app_set_up_sandbox`                                                      | Setting up the provider's command sandbox on this PC                  |
| `app_get_runtime_choice`, `app_set_runtime_choice`                        | Running on Windows or in [WSL2](wsl.md)                               |
| `app_raise_budget`                                                        | Budget increases on existing tasks                                    |
| `app_register_project`, `app_browse_project`                              | Direct registration and folder browsing                               |
| `app_trust_task_folder`                                                   | Trust an undecided project for future turns of the selected task      |
| `app_read_folder_trust`, `app_write_folder_trust`                         | Read and change native project trust                                  |
| `app_rename_project`, `app_remove_project`, `app_remove_missing_projects` | [Project management](panel-guide.md#manage-projects)                  |
| `app_set_tasks_archived`, `app_preview_task_deletion`, `app_delete_tasks` | [Archive](panel-guide.md#archive-tasks) and deletion                  |
| `app_set_task_read`, `app_mark_tasks_read`, `app_mark_task_unread_from`   | [Read state](panel-guide.md#read-and-unread-tasks)                    |
| `app_set_task_speed`                                                      | A task's [speed](configuration.md#speed) from its next turn           |
| `app_set_task_pins`                                                       | [Pinned tasks](panel-guide.md#pin-tasks)                              |
| `app_mark_updates_seen`                                                   | Mark [pending updates](panel-guide.md#pending-worker-updates) as seen |
| `app_steer_queued_message`                                                | Moving a queued message into the running turn                         |

For `list_tasks` and `app_list_tasks`, `archived` accepts `exclude` (default),
`include` or `only`. Archived tasks carry `archived_at`.

Before deleting tasks, show the user the resources from
`app_preview_task_deletion`. Preview again if resources change.

For permissions routed to `parent_agent`, use `submit_input` with the pending
request ID. User-routed permissions, human-only Codex commands and Claude calls
that Auto mode could not check require the panel's **Approve** or **Deny**
buttons. The parent can answer questions. The service checks ownership and the
request ID for every answer.

Each app-only tool's description in `src/core/service/platform/server/tools/`
covers its inputs, paging and results.

The Codex panel uses the
[MCP Apps bridge](host-capabilities.md#panel-network-access). The
[Claude Code pane](architecture.md#runtime-boundaries) uses `panel_call`.

### Settings transfer

`app_export_settings` returns a JSON string in `document`. The export contains a
`format` number, the extension `version` and the user's saved nested `settings`.
Format 3 supports provider-tagged profile models. `app_import_settings` accepts
format 2 and 3 with user authority and lists the dotted paths it skips.

`app_save_settings_file` writes the user's settings export to a new file in the
service computer's home folder. The panel uses it only when neither the host nor
the browser can save the file. It accepts no destination or file contents from
the caller and returns the saved path. See
[Copy settings between computers](configuration.md#copy-settings-between-computers).

## Parent delegation protocol

`src/core/service/platform/host/instructions.ts` defines the server
instructions, and `src/core/shared/tasks/conversation/parent-protocol.ts`
defines the parent protocol. Each rule appears once in what the model sees:

| Source                        | Content                 | Delivered in                                 |
| ----------------------------- | ----------------------- | -------------------------------------------- |
| `serverInstructions`          | The delegation workflow | Server instructions for every MCP entrypoint |
| `PARENT_SUPERVISION_PROTOCOL` | Polling and completion  | The `list_messages` description              |

Tool descriptions own each tool's contract, because hosts can drop server
instructions. The delegation skill covers the judgment calls the tools leave to
the agent and defers to the tool descriptions.
