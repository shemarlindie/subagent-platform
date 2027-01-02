# Host capabilities

Use this guide to change how the service works with Codex or Claude Code, or to
check what has been verified in each app. For how people use the panel, see the
[panel guide](panel-guide.md).

## Project context and registration

Model-supplied paths and conversation IDs never grant access. Claude Code
supplies the [session project](#claude-code-session-project). Codex supplies a
[directory hint](#directory-hint), which the service checks against approved
projects.

The service resolves context in this order:

- The conversation comes from an explicit argument, then the optional
  [`openai/session`](https://developers.openai.com/plugins/reference), then the
  Codex `threadId`.
- An explicitly selected owned task supplies its own scope. Conflicting
  repository, revision or conversation arguments cause an error.
- `conversation_id: null` bypasses host correlation and means all chats.
- `start_task`, `list_tasks`, `get_usage` and `wait_for_tasks` always use the
  chat the app reports. `list_tasks` and `get_usage` take a `scope` of `chat`
  (default), `project` or `all`.
- Global launches ignore chat and directory context.

## Codex

### Panel surfaces

The panel advertises `inline` and `fullscreen` display modes and prefers
`inline`. Codex decides the placement.

| Entrypoint                          | Result                                                         |
| ----------------------------------- | -------------------------------------------------------------- |
| `open_subagent_platform`            | Opens the thread panel.                                        |
| `app_open_subagent_platform_global` | Opens the global panel. App only.                              |
| `start_task`                        | Opens the new task's Chat or refreshes an open panel in place. |

The global entrypoint supplies the **Delegated Work** sidebar icon as
[`brand-glyph-black.svg`](../assets/brand/brand-glyph-black.svg) and
[`brand-glyph-white.svg`](../assets/brand/brand-glyph-white.svg). Keep them pure
black and pure white, because Codex dims the icon. After changing one, rebuild,
restart the service and reload the MCP connection.

### Panel network access

Codex's sandbox CSP blocks the panel from connecting to the loopback service.
The panel sends every read and write through the authenticated MCP Apps bridge
and holds no bearer token. It pauses
[long polling](architecture.md#context-and-result-delivery) when the host marks
the document as hidden.

### Panel messages to the parent chat

**Ask Codex** and **Send to Codex** in
[pending worker updates](panel-guide.md#pending-worker-updates) use the portable
`App.sendMessage` call, only when the user submits.

- Observed: during an active parent turn, Codex queues the message. After the
  turn ends, the first queued message arrives as an MCP App message and starts
  the next parent turn. The API has no steer option.
- Untested: delivery to an already idle thread.
- A queued result does not show that Codex received the message or began a new
  turn.

### File downloads

**Export file** and visual and image downloads use the portable
`App.downloadFile` call when the host advertises `downloadFile`. Without it,
settings exports go to the home folder, and other downloads show that the host
can't save files.

Observed in the Codex desktop app 26.1117: Codex asks the user to confirm each
download and saves to `~/Downloads`. A cancelled dialog returns an error, which
the panel can't tell apart from a refusal.

### Opening files

When the host advertises `capabilities.experimental["openai/files"]`, the panel
opens attachments, worker file links, Codex file citations, changed files and
image visuals in the host's viewer through `openai/files/open`. Other hosts use
the panel's preview for attachments, show file links as text and leave out
**Open**.

Verified in the Codex desktop app 26.1120 with PDFs, images and text. The thread
panel gets `openai/files`, but the **Delegated Work** sidebar panel doesn't.

### Directory hint

The Codex [host adapter](architecture.md#host-adapters) advertises
`capabilities.experimental["codex/sandbox-state-meta"]` and reads `sandboxCwd`
as the directory hint. The service treats it as a local `file:` URI and resolves
its canonical Git root. Without one, it uses the nearest registered folder, then
the directory itself. The adapter inherits no host permission profile.

**New task** defaults to the chat's approved folder unless the caller passes
`repository`. Without either, the panel checks the chat's unarchived tasks. It
selects the only approved checkout or shows **Choose project** if there are
several.

The adapter follows the public Codex source, last checked at `rust-v0.180.0`:

- [MCP tool metadata](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/core/src/mcp_tool_call.rs)
  supplies `threadId`.
- [Sandbox metadata](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/codex-mcp/src/sandbox_metadata.rs)
  defines the capability names and `sandboxCwd`. It lists
  `codex/sandbox-state-meta` as a deprecated alias of `codex/sandbox-state`.
- [PathUri](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/utils/path-uri/src/lib.rs)
  defines the file URI form.

### Composer mentions

Composer mentions are turned off because the flow in Codex is unverified. To
test them, set `composerMentionsEnabled` to `true` in
`src/hosts/codex/service/mentions.ts`.

### Plugin startup

`mcp.json` launches the packaged stdio proxy described in
[Runtime boundaries](architecture.md#runtime-boundaries). Its working directory
belongs to the installed package, so it can't identify the chat project.

## Claude Code

The [mod](claude-code-mod.md) draws the pane and calls the service through the
`subx` MCP server. The proxy starts with `CLAUDE_PROJECT_DIR` and
`CLAUDE_CODE_SESSION_ID`. The mod sends the new session ID after `/clear` or
`/resume`, even when the pane is closed. While the pane is closed and no tasks
are running, work started elsewhere appears on the next refresh, such as when
you reopen the pane. Claude workers disable the plugin to prevent recursive
delegation.

| Surface            | Changed files                                  | Inline images              |
| ------------------ | ---------------------------------------------- | -------------------------- |
| Desktop            | Markdown links in local Code sessions          | PNG and SVG                |
| Terminal           | **Open** if the terminal handles `file:` links | PNG in supported terminals |
| VS Code and mobile | **Copy path**                                  | SVG. PNGs show alt text.   |

The pane uses Markdown `file:` links for images the worker viewed and files in
replies. Treat these as plain text in VS Code and mobile. HTML visuals and other
image formats have no inline preview.

When a permission request is too large to draw, the pane writes it to a file for
**Copy path**. It removes the file when the request clears, the task changes, or
the pane or session closes, and removes any older than a day at startup.

### Claude Code session project

Claude Code supplies the session folder in `CLAUDE_PROJECT_DIR`. `start_task`
requires a usable session folder even when `repository` names
[another approved project](configuration.md#repository-access). Starting there
leaves the session project's approval unchanged.

Within the session project, subfolders resolve to their Git checkout or the
nearest approved folder. An approved ancestor never replaces a plain session
folder. If a linked worktree of the session project sits outside the session
root, its nested repositories need their own sessions. For another project's
linked worktree, pass its checkout root.

## Verification boundary

Transport tests check scope and protocol behavior. The sidebar startup check ran
in Codex. [Pane captures](ui-verification.md#claude-code-pane-captures) replay
VS Code and mobile drawings in the desktop renderer. Check placement, folder and
mention selection, file opening and message delivery in the host. See the checks
for [Codex](ui-verification.md#checks-in-codex) and
[Claude Desktop](claude-code-mod.md#check-in-claude-desktop).
