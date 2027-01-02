# MCP reference

Both plugins expose task tools through stdio. The Codex proxy and authenticated
HTTP `/mcp` endpoint also serve the Delegated Work MCP App. Claude Code's
[native pane](host-capabilities.md#claude-code) uses a private
[`panel_call` tool](architecture.md#runtime-boundaries) for panel actions.

The HTTP endpoint uses protocol revision `2026-07-28`. The stdio proxies also
serve older revisions. Use tool discovery for current input schemas.

## Task tools

The [server instructions](../src/core/service/platform/host/instructions.ts) and
each tool's description explain how to delegate a task, follow it and answer it.

After five minutes, `list_workers` returns the previous list while refreshing
it. A partial or failed read keeps the last complete list. Set `catalog` to
`refresh` to wait for a new read. Pass `provider` if the model has no
[unique match](configuration.md#provider-selection).

`respond` uses the `type` and IDs from `pending_response`.

- For `question` and `permission`, pass `task_id` and `request_id`. Questions
  take `answers` keyed by question text. Permissions take `approved` and an
  optional `message`.
- For `project_access`, pass `request_id` and `approved`. Retry the same start
  once after approval.
- For `project_review`, pass `requests` (`task_id` and `request_id` pairs) and
  the offered `action` or `cancel`. Omit `servers` to keep the checkbox choice.
  When offered, pass `servers: false` to approve without project MCP servers.

When `decision_maker` is `user`, permissions require the panel. For
`project_access` and `project_review`, the stdio proxy requests confirmation for
one decision. If the host can't confirm or an API client receives
`confirmation_required`, follow `next_step`. A parent can approve a group only
with delegation and consent for every task.

`delete_tasks` always needs the same confirmation, or **Delete task** in the
panel.

Start `description` with a short title line and a blank line, then the full
worker request. The task title is the first sentence of that line, cut to 120
characters. The original title determines the worktree branch and folder names.

Set per-task permissions under `provider_options.codex` or
`provider_options.claude`. Claude also accepts `sandbox: true` to sandbox Bash
for one task. Only you can turn off a sandbox enabled in settings. See
[Worker permissions](configuration.md#worker-permissions) and
[Session restrictions](configuration.md#session-restrictions).

### Waiting for tasks

Each `wait_for_tasks` result has a `marker`. Pass it to the next call to get
what changed since, including between calls. A first call without `marker`
returns unread replies and tasks that can't go on. Waiting marks nothing as
read.

A call lasts up to 50 seconds. In an interactive Claude Code chat, the proxy
answers with an
[MCP task](https://code.claude.com/docs/en/mcp#mcp-tasks-that-run-on-the-server)
that lasts until something changes or Claude Code closes, and the result wakes
the chat.

### Worker plans

A worker can show a plan for its current turn. `get_task` returns it as `plan`,
with each step's `content` and `status`. `list_tasks` summaries and
`list_messages` add `plan: { done, total, current?, stale? }`, where `stale`
means a message reached the worker after its latest plan update. A plan update
doesn't end a `list_messages` wait.

### Worker wrap-ups

`list_messages` returns a reply's `wrap_up` with a `recap` and an `ask` with
`actions` when the next move waits on someone. Each action is a `{ label }` to
send back as the answer. The Codex panel shows them as buttons. `blocked` means
the worker can't go on until someone answers. `list_tasks` summaries include
`reply.recap` and, when set, `reply.ask` and `reply.blocked`. If you started the
turn with `send_message`, answer the `ask`. Ask the user only when the decision
is theirs.

### Worker visuals

A worker writes an HTML, SVG, PNG or JPEG file in its task's `visuals/staging`
folder and passes its path to `show_visual`. The service copies the file to
`<data>/tasks/<task id>/visuals/published`. Worker access depends on
[session restrictions](configuration.md#session-restrictions).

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
  when there are no changes. Binary changes also fail and name the file, so
  `paths` can leave it out. A change to line endings alone may not show.
  Untracked symlinks and changes inside submodules are left out.
- File references take any regular file. Images and documents keep their type,
  other binary files are stored as `application/octet-stream`, and a line range
  needs a text file. Path checks are best-effort and do not provide filesystem
  isolation.
- Attachments can total up to 50 MiB per message. Errors name the attachment and
  suggest `paths` or a line range.

The panel also accepts [local files](panel-guide.md#start-from-the-codex-panel)
with a user request or follow-up.

### Waiting message limit

A task accepts up to 10 waiting messages, counting queued messages and pending
steers. At the limit, an interrupting send or a message to an idle task can
still go through if the next turn can take input without growing the queue.

### Cost limit changes

`update_budget` changes an idle task's
[cost limit](configuration.md#cost-limits). To continue the task, call
`send_message` afterwards. The returned `budget` has `previous_max_cost_usd`,
`max_cost_usd` and `cost_usd`, Claude's estimate of the amount spent. `cost_usd`
is `null` when unavailable and separate from
[plan usage](panel-guide.md#plan-usage).

### Retrying message sends

`send_message` and `app_send_message` accept an optional `request_id`. Use a
unique ID for each intended message. When a response is uncertain, retry with
the same ID, task, sender, text and delivery.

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

`list_messages` includes `changes` on the turn's reply when the worker recorded
edits or gaps. A failed or interrupted turn with edits and no reply has a
`kind: "outcome"` entry instead. A late child edit can return an updated entry
after your cursor. Replace the entry with the same `id`, even if the update
removes `changes`.

- `files` lists net edits in workspace-relative path order. Each entry has
  `path`, `status` (added, modified or deleted), `source` (tool or command),
  `additions`, `deletions` and `incomplete`. Edits that cancel out in the
  recorded patches drop out.
- An incomplete file stays in the list with null counts. The turn's `additions`
  and `deletions` count only complete files.
- `unrecorded_commands` means some command edits may be missing. When known,
  `no_git` describes the folder during that turn.

Use `get_task` to find the workspace. Files may include later edits by others.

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

Turning off [**Additional chat tools**](panel-guide.md#ask-in-chat) makes the
tools it covers app-only too. Claude Code's list leaves them out.

Model-visible tools may read settings and change ordinary defaults. The `schema`
that `get_settings` returns gives field types, available choices, and bounds,
and marks user-only groups with `userOnly: true`. Changing those, manually
registering folders, and editing folder trust need an app-only tool. See
[the app-only tools](../src/core/service/platform/server/tools/user-tools.ts).

For `list_tasks` and `app_list_tasks`, `archived` accepts `exclude` (default),
`include` or `only`. Archived tasks carry `archived_at`.

If `app_start_task` returns `project_review`, no task exists yet. Resubmit the
draft with the request ID in `project_answer`. For existing tasks,
`app_set_review_servers` updates the pending choice without approving.
`app_respond` requires an explicit `servers` value on approval when offered.

Before calling `app_delete_tasks`, show the user the resources from
`app_preview_task_deletion`. Preview again if resources change.

### Settings transfer

`app_export_settings` returns a JSON string in `document`. The export contains a
`format` number, the plugin `version` and the user's saved nested `settings`.
Format 3 supports provider-tagged profile models. `app_import_settings` accepts
format 2 and 3 with user authority and lists the dotted paths it skips.

`app_save_settings_file` writes the user's settings export to a new file in the
service computer's home folder. The panel uses it only when neither the host nor
the browser can save the file. It accepts no destination or file contents from
the caller and returns the saved path. See
[Copy settings between computers](configuration.md#copy-settings-between-computers).

## Parent delegation protocol

Server instructions say what the server does and when to bring up delegated
work. Tool descriptions own each tool's contract, and the delegation skill
covers the judgment calls they leave to the agent.

Keep the overview in the first line of the instructions. Codex shows a model
only that line, up to 250 characters, until it searches for our tools.

Keep the instructions and descriptions short. Codex repeats the instructions on
every tool, cuts them and each description at 1,000 bytes, and hides tools
without an error when one is over 8,000 bytes or plugin tools total more than
64,000. These limits cover plugins in the Agent Plugins format, like ours, and
those plugins share the total, so leave room. The
[size test](../src/hosts/codex/service/tool-sizes.test.ts) holds ours to lower
limits.
