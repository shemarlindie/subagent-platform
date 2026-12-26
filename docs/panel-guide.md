# Delegated Work panel

Use the panel to follow tasks, answer workers and review their changes:

| To                     | Claude Code                           | Codex desktop app                                                 |
| ---------------------- | ------------------------------------- | ----------------------------------------------------------------- |
| Open the panel         | Enter `/delegated-work`               | Ask Codex to open it, or select **Delegated Work** in the sidebar |
| Start or steer a task  | Ask in chat                           | Ask in chat, or use **New task** and the message box in a task    |
| Read the conversation  | **Conversation**                      | **Chat**, with every tool call in **Activity**                    |
| Answer a worker        | **Needs you**, or tell Claude in chat | **Chat**                                                          |
| Review edits           | **Changes**                           | **Changes**                                                       |
| Change settings        | **Manage → Settings**                 | **Settings** in the panel header                                  |
| See other chats' tasks | **Manage → All conversations**        | Open the panel from the sidebar                                   |

In Claude Desktop, you can also click the task preview above the message box or
under the call that started the task.

## Start a task

Say what you want done and which worker should do it. Claude Code uses Codex by
default, and Codex uses Claude.

Tasks work in one of two places:

- **Your current checkout**, the default, including uncommitted changes.
- **A worktree**, a separate checkout on its own branch, created from a
  committed revision. Use it to run tasks side by side or keep edits apart until
  you merge them. The project needs a Git repository with a commit.

Each task uses a worker profile. **Reviewer** and **researcher** are for work
that shouldn't edit files, and **implementer** is for changes. See
[Worker permissions](configuration.md#worker-permissions) for what each can do.

### Start from the Codex panel

Choose **New task**, then pick a model and reasoning level under the message.
The model also picks the worker, so choosing a Codex model runs the task on
Codex. Your choice becomes the default for that profile.

Click the project or branch in **New task** to switch checkouts. Filtering a
Codex chat by project doesn't change where the task runs.

**More options…** opens **Advanced task**, where you can set the workspace,
permissions and budgets for one task without changing your defaults.

To attach files, drop or paste them on the message or choose **Attach files**. A
message takes up to 20 files totaling 50 MiB.

### Review a checkout

If a worker needs project settings, check the worker, full path and listed tasks
in Chat or **Needs you**. **Needs you** includes requests hidden by the project
filter. Each answer covers just the listed starts. Other projects can start
independently.

- **Trust folder and start** saves Codex trust. If Codex marks the folder
  untrusted, **Open restricted** keeps that choice.
- **Allow and start** saves Claude settings approval and the displayed MCP
  choice. Review the [scope and risks](configuration.md#session-restrictions)
  before deciding.
- If you approved the checkout elsewhere, choose **Continue** to recheck
  settings and start the listed tasks.
- A separate worktree prompt applies only to that task. Compare both paths and
  the revision. A Git filter can run before the worker starts, and the two
  checkouts can have different permission rules.

Closing the pane keeps a delegated request waiting. **Cancel** ends the listed
starts or returns you to your manual draft. If approval succeeded but startup
paused, fix the reported problem and choose **Retry**. Keep the same task.

## Follow a task

A task's dot is yellow when it needs input or waits for a rate limit, gray when
queued, pulsing gray while working and the accent color when unread.

The project filter groups linked worktrees with their main project. The number
beside the filters counts tasks in other projects that need your input. Select
it to open the next one.

A worker's plan shows while it works. When it finishes, its reply can end with a
recap and a question. In Codex, buttons under the reply send your answer. In
Claude Code, answer in chat.

### Read and unread tasks

A task becomes read when you reach its latest message. A **New** divider marks
where you left off. The parent agent reading a reply doesn't mark it read for
you.

To change it yourself, use **Mark read** or **Mark unread** in the task's
actions, **Mark unread from here** on a reply, or **Mark all read** on the list.
Claude Code also has **Mark read through here** in a conversation.

### Activity in Codex

**Activity** lists messages, tool calls, commands and child agents. **View
activity** on a reply in Chat jumps to that turn. The list keeps the latest 200
events. Earlier turns load when you open them from Chat.

**Debug details** shows the data behind an event. File contents and the worker's
original responses are stored only when you turn on
[full events](configuration.md#environment-variables).

## Answer and steer

### Questions and permissions

Permission requests show the full command or input, and nothing runs until you
approve it. Questions can have several parts, and you can skip any of them. Your
parent agent can answer questions too.

If a permission request is too large for the Claude Code pane, choose **Copy
path** and open the full request in an editor before you decide. If a question
is too large, ask Claude Code to answer it.

### Steering, queues and budgets

In Claude Code, tell Claude what to pass on. In the Codex panel, type in the
task's message box:

| Key                             | Does                                                           |
| ------------------------------- | -------------------------------------------------------------- |
| Enter                           | Starts the next turn, or steers the worker while it runs       |
| Cmd+Enter or Ctrl+Enter         | Queues the message for a later turn                            |
| `/` at the start of the message | Lists the commands and skills the worker supports in this task |

- A steer reaches the worker after its next tool call. If the worker finishes
  first, it goes to the front of the queue. **Interrupt and send now** stops the
  turn and delivers it right away.
- Messages wait in the queue while a worker waits for your answer. A task holds
  up to 10 waiting messages. You can edit, reorder or remove them.
- Interrupting a task pauses its queue. Choose **Resume**, or send another
  message.
- When a task reaches its cost or runtime limit, raise the limit in the task. In
  Claude Code, then ask Claude to continue. See
  [Budgets](configuration.md#budgets).

If the Codex panel can't confirm that a message was sent, the text stays in the
message box. Sending it again won't create a duplicate. After a reload, check
Chat before you resend.

### Pending worker updates

In a chat, the panel counts replies, failures and questions that the parent
agent hasn't read yet. Select the count to review them, then choose **Send to
Codex**, or **Review message** and **Send** in Claude Code. **Mark seen** clears
the count without sending anything.

To bring one task into the chat, choose **Bring to Codex** or **Bring to Claude
Code**. You can edit the message before it's sent.

## Review changes

**Changes** lists the files a task edited, for the whole task or only its latest
turn. The record stays after you commit the files or remove the worktree. Some
edits can't be recorded, and the view says so when that happens. See
[Recording limits](mcp-reference.md#recording-limits).

In Claude Code, select a file or **Ask Claude Code** to have Claude go through
the changes with you. The Codex panel shows the diffs.

In Codex, **Preview** shows a file as it is now, including later edits by
others. **Viewed** collapses a file until it changes again.

### Worktree actions

The service never merges a worktree's changes. In Codex, **Changes** gives you
the checkout, diff and push commands, and two ways to clean up:

- **Remove worktree** keeps the branch, and asks before it discards uncommitted
  changes.
- **Delete local branch** is a separate step. Remote branches stay.

If you message the task later, its worktree is created again from the branch, or
from the original commit if the branch is gone.

## Manage tasks

Search matches titles, descriptions, IDs, branches and paths. Rename, pin,
archive and delete are in each task's actions. In Codex, click a task's title to
rename it, and drag pinned tasks to reorder them.

### Archive tasks

Archiving stops pending work and discards queued messages. An hour later, the
service removes the task's worktree unless it has uncommitted changes or a
command may still be running. The branch stays.

To restore a task, send it a message or unarchive it. Archived tasks are under
**Manage → Archived tasks** in Claude Code and **Projects → View archived
tasks** in Codex.

### Delete tasks

**Delete task** removes the task's history and recorded edits, its local branch,
and its worktree with any uncommitted changes. Project files and remote branches
stay.

**Also delete the agent task** removes the worker's own session too. For Codex,
that includes its child sessions and generated images. Review the list before
you confirm. If something can't be deleted, the dialog says what's left and lets
you try again.

### Work with several tasks in Codex

Command-click or Ctrl-click a row to start a selection, and Shift-click to
extend it. Right-click the list to archive, pin or mark the selected tasks.
Press Escape to clear the selection.

### Undo and redo in Codex

Cmd+Z or Ctrl+Z undoes your last change in the panel, and Shift+Cmd+Z or Ctrl+Y
redoes it. This covers archiving, renaming, pinning, read state, queued messages
and project changes. It can't undo sending, interrupting, answering, raising a
budget or deleting. Undoing an archive brings the task back without the work it
stopped.

## Manage projects

In Codex, open **Delegated Work** in the sidebar and choose **Manage projects…**
from the project menu. An individually registered project's actions include
**Codex folder trust…**. For Claude, see
[Project approvals](configuration.md#claude-session-restrictions).

Removing a project revokes its [approval](configuration.md#repository-access).
An approved parent folder or main checkout can still give access. If a task
loses access, both apps offer **Add project**.

**Also remove task data** deletes the project's tasks in every chat. See
[Delete tasks](#delete-tasks).

## Plan usage

Turn on **Settings → Appearance → Plan usage meter** in Codex to see how much of
your worker's plan is used. Claude Code shows the meter on Codex tasks. Select
it to see each limit and when it resets.

Costs are estimates at API list prices. Codex doesn't report a cost for each
task.

## Get diagnostics

**Settings → About** shows versions, paths and each worker's status, and copies
them for a bug report.

## What Claude Code can show

- Claude Desktop and supported terminals show PNG images. SVGs show everywhere
  except the terminal. HTML visuals don't have a preview, so open the file or
  use the Codex panel.
- In a narrow terminal, the pane may not open by itself. Enter
  `/delegated-work`.
- If the pane can't connect after you install the plugin mid-session, restart
  Claude Code or reconnect `subx` in `/mcp`.
