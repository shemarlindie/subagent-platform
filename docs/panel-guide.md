# Delegated Work panel

Use the panel to follow tasks, answer workers and review their changes:

| To                     | Claude Code                           | Codex desktop app                                                 |
| ---------------------- | ------------------------------------- | ----------------------------------------------------------------- |
| Open the panel         | Enter `/delegated-work`               | Ask Codex to open it, or select **Delegated Work** in the sidebar |
| Start or steer a task  | [Ask in chat](#ask-in-chat)           | **New task** and the message box in a task, or ask in chat        |
| Find an earlier task   | **Search tasks**                      | Search the task list                                              |
| Read the conversation  | **Conversation**                      | **Chat**, with every tool call in **Activity**                    |
| Answer a worker        | **Needs you**, or tell Claude in chat | **Chat**                                                          |
| Change settings        | **Manage → Settings**                 | **Settings** in the panel header                                  |
| See other chats' tasks | **Manage → All conversations**        | Open the panel from the sidebar                                   |

In Claude Desktop, you can also click the task preview above the message box or
under the call that started the task.

## Ask in chat

You can do most of what the panel does by asking your agent. Use your own words
in a Claude Code or Codex chat:

| To                         | Try                                                                          |
| -------------------------- | ---------------------------------------------------------------------------- |
| Start a task               | "Ask Claude to look into the flaky login test."                              |
| Check on your tasks        | "How are the reviews going?" or "What did I miss?"                           |
| Follow up or steer         | "Have Codex fix the issues it found." or "Tell it to skip the tests."        |
| Stop a task                | "Stop the checkout audit."                                                   |
| Recover a stopped task     | "Why did the audit stop?" or "Send that message again."                      |
| Manage queued messages     | "Move the third message to the front." or "Remove the last one."             |
| Rename or pin tasks        | "Rename it to Login fix." or "Pin the release audit at the top."             |
| Mark tasks read or unread  | "Mark the finished reviews read."                                            |
| Archive or restore tasks   | "Archive the finished tasks."                                                |
| Delete tasks               | "Delete the two test tasks."                                                 |
| Find an earlier task       | "Find the task about the login redirect."                                    |
| Check usage                | "How much of my Codex plan is left?" or "Which tasks ran longest this week?" |
| Change speed or cost limit | "Raise the limit to $5."                                                     |
| Change default settings    | "Use worktrees by default."                                                  |

To load fewer tools in your chats, turn off **Settings** > **Chat and
approvals** > **Additional chat tools**. Agents can still start, follow, steer,
stop, find, and archive tasks. The change applies to new chats. In Codex,
restart the app first.

Checking on tasks, finding them, and asking about past usage cover work started
in that chat. To include everything, ask about all your projects.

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

In **New task**, expand the summary below the message to change the model or
reasoning level for this task. The model determines which worker runs it. Choose
**Default** to use the profile’s settings. To change those defaults, go to
**Settings → Worker profiles**.

Click the project or branch in **New task** to switch checkouts. Filtering a
Codex chat by project doesn't change where the task runs.

**More options…** opens **Advanced task**, where you can set the workspace,
permissions and the cost limit for one task without changing your defaults.

To attach files, drop or paste them on the message or choose **Attach files**. A
message takes up to 20 files totaling 50 MiB.

### Review a checkout

In chat, “approve this project review” uses the current MCP checkbox choice. Say
“approve without project MCP servers” to keep them off. Unless you delegated the
decision, confirm it in the host or in **Needs you**.

**Needs you** spans all project filters. Only the listed tasks start. Check
[settings access](configuration.md#session-restrictions) before approving. In a
worktree, Git filters can run before startup and permission rules can differ.

Closing a review leaves delegated tasks waiting. **Cancel** keeps a manual
draft.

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
| Cmd+Enter or Ctrl+Enter         | Queues while busy, starts a turn when idle                     |
| `/` at the start of the message | Lists the commands and skills the worker supports in this task |

- A steer reaches the worker after its next tool call. **Interrupt and send
  now** stops the turn to send pending steers. If the worker finishes first,
  they move to the front of the queue with their text and order fixed.
- Messages queue while the worker waits for your answer or permission. You can
  edit, reorder or remove queued messages in the Codex panel or
  [in chat](#ask-in-chat). The
  [10-message limit](mcp-reference.md#waiting-message-limit) includes pending
  steers.
- Interrupting a task pauses its queue. Choose **Resume** in the Codex panel,
  [ask in chat](#ask-in-chat), or send another message.
- Changing an idle task's [cost limit](configuration.md#cost-limits) doesn't
  restart it. Send a follow-up or ask Claude Code to continue.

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

Look below the worker's reply in **Conversation** or **Chat**. If the turn
failed or stopped before a reply, look at the end of that turn. Line totals
exclude files with [incomplete edits](mcp-reference.md#recording-limits).

In a Codex chat, select a linked filename to open the current file, which can
include later edits. See
[file actions and previews](host-capabilities.md#claude-code) for Claude Code.

## Manage tasks

Search matches titles, descriptions, worker profiles, IDs, branches and paths.
Rename, pin, archive and delete are in each task's actions. In Codex, click a
task's title to rename it, and drag pinned tasks to reorder them.

### Archive tasks

In the panel, archiving stops pending work and discards queued messages. An hour
later, the service removes the task's worktree unless it has uncommitted changes
or a command may still be running. The branch stays.

[In chat](#ask-in-chat), your agent asks before stopping pending work, unless
you already told it to.

To restore a task, [send it a message](task-continuation.md#continue-a-task) or
unarchive it. Archived tasks are under **Manage → Archived tasks** in Claude
Code and **Projects → View archived tasks** in Codex.

### Delete tasks

**Delete task** removes the task's history and recorded edits. It can also
delete the local branch and worktree, including uncommitted changes. If Git
still lists a moved worktree's branch as checked out, the branch appears under
**Will remain**.

**Also delete the agent task** removes the worker's session. For Codex, that
includes child sessions and generated images. If deletion stops partway through,
you can retry the remaining items.

[In chat](#ask-in-chat), you confirm before anything is deleted, and the
worker's session stays unless you ask to delete it too.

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

Open **Settings → Providers** in either app. Under **Codex**, check or change
folder trust. Under **Claude**, change MCP access or revoke a saved project
approval. Worktrees with their own approval appear separately.

For one checkout, open the task’s **Details**. In Codex you can also choose
**Manage projects…** from the project menu in the **Delegated Work** sidebar.

Removing a project revokes its [approval](configuration.md#repository-access).
An approved parent folder or main checkout can still give access. If a task
loses access, both apps offer **Add project**.

**Also remove task data** deletes the project's tasks in every chat. See
[Delete tasks](#delete-tasks).

## Plan usage

Turn on **Settings → Appearance → Plan usage meter** in Codex to see how much of
your worker's plan is used. Claude Code shows the meter on Codex tasks. Select
it to see each limit and when it resets.

You can also [ask in chat](#ask-in-chat) about plan limits and what past tasks
cost, even with the meter off. Plan limits cover the accounts your workers use,
which can differ from the app's own.

Costs are estimates at API list prices. Codex doesn't report a cost for each
task.

## Get diagnostics

**Settings → About** shows versions, paths and each worker's status, and copies
them for a bug report.

## What Claude Code can show

- For HTML visuals, open the file or use the Codex panel.
- In a narrow terminal, the pane may not open by itself. Enter
  `/delegated-work`.
- If the pane can't connect after you install the plugin mid-session, restart
  Claude Code or reconnect `subx` in `/mcp`.
