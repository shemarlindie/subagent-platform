# Delegated Work panel

Use this guide to operate Delegated Work or check its user-visible behavior.
This guide uses Codex labels and controls. See
[Claude Code](host-capabilities.md#claude-code) for differences in the pane.

- [Panel architecture](panel-architecture.md) covers implementation, including
  [loading and pending UI](panel-architecture.md#loading-and-pending-ui).
- [Local development](development.md) covers setup.
- [UI verification](ui-verification.md) covers browser checks.

## Project and chat integration

- **Thread launch** shows the conversation's tasks and chat project. It offers
  **Allow tasks here** when the project needs approval.
- **Global launch** shows tasks across conversations and offers project
  selection and **All chats**.
- Opening an owned task uses that task's scope.

See [Host capabilities](host-capabilities.md#project-context-and-registration)
for how the panel resolves context.

Changing scope closes unsent forms.

Inline mode shows the scope, nonzero counts and one task. Click the task to open
it, or **Open panel** to expand when the host supports it.

### Manage projects

Open **Manage projects…** from the global project menu. Expand a project's
worktree count to see inherited checkouts. Separately approved worktrees have
their own rows.

Click a name to rename it. Use **…** to remove a project or change **Codex
folder trust…** for a separately approved checkout.

Removing a project revokes its saved approval and leaves Codex folder trust
unchanged. A parent folder or main checkout can still grant
[access](configuration.md#repository-access). Use **Review** to revoke approvals
for missing folders in bulk.

A running turn can finish after its project is removed, and its queued messages
pause. To continue, choose **Add project** in the task, then **Resume** the
queue or send a message.

**Also remove extension task data** [deletes tasks](#handoff-and-deletion)
across all chats for the reviewed folders, including tasks hidden by search.
Confirm separately to discard uncommitted edits or delete provider sessions.

## How tasks run

- **Workspace.** Tasks work in the approved checkout by default, including its
  uncommitted changes. Choose `worktree` to work from a committed revision in a
  separate checkout. The service never merges changes. See
  [Worktree actions](#worktree-actions).
- **Folders without commits.** Tasks use the project folder even when your
  default is an isolated worktree.
- **Permissions.** Codex reviewers and researchers have read-only project
  access. Claude defaults to plan mode for those profiles. See
  [Worker permissions](configuration.md#worker-permissions).
- **Budgets.** Runtime and cost budgets span turns. Costs are estimates at API
  list prices, and cost limits apply to these estimates. See
  [Raise a task budget](task-continuation.md#raise-a-task-budget).

## Tasks and settings

### About

**Settings > About**, the last section, provides copyable diagnostics for bug
reports, including the selected CLI path and the data directory. Local commit
and working tree details describe the build or source startup. Rebuild to update
a built service's snapshot, or restart a service running from source.

Use the upgrade icon beside a CLI version for installation guidance and
**Recheck version**. See
[Claude upgrade guidance](claude-cli.md#upgrade-guidance) and
[Codex upgrade guidance](codex-cli.md#upgrade-guidance).

### Find and inspect tasks

Search matches task titles, descriptions, profiles, IDs, launch branches and
checkout paths. The task list offers these filters:

| Filter          | Tasks                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------- |
| Unread          | Tasks with something you haven't seen. See [Read and unread tasks](#read-and-unread-tasks). |
| Needs attention | Tasks waiting on a question, permission request, blocked wrap-up or rate limit reset.       |
| Failed          | Errors, reached limits, service restarts and compaction failures.                           |
| Working         | Other unfinished tasks, including tasks with queued follow-up turns.                        |
| Done            | Completed tasks and tasks you stopped.                                                      |
| All             | Every task.                                                                                 |

The default is the first nonempty filter after Unread. Press `/` to search and
Escape to clear it.

Under **All projects**, linked worktrees share the main checkout's group. The
label shows the launch branch or a short path. **Missing checkouts** holds older
tasks with no known project.

A task's dot is yellow when it needs input or waits for a rate limit, gray when
queued, pulsing gray while working and the accent color when unread.

### Act on several tasks

Command-click a row (Ctrl-click on Windows or Linux), press Shift+Space on it,
or choose **Select task** after right-clicking or holding it. Click or press
Space to toggle more rows. For a range, click either endpoint, then Shift-click
the other.

The list header shows the selection count. Right-click or hold the list, or
press Shift+F10, to archive, pin or unpin the selection, mark it read or unread,
or select all shown rows. **Undo** reverses the whole action. Press Escape or
click blank space to exit. Changing the search, filter, project, or conversation
clears the selection.

### Pin tasks

Hover over or focus a row to **Pin task** or **Unpin task**. You can also use
the row's context menu. Drag a pinned row or press Alt+Up or Alt+Down to move
it.

Pins stay above other tasks regardless of the status filter. Project and search
still apply.

### Read and unread tasks

A task becomes unread when it has a worker message or reply, a turn end, a
failure, or a question or permission request you haven't seen.

A task becomes read when its Chat tab shows the latest message. Opening an
unread task places a **New** divider above the first unseen item and scrolls to
it.

- **Task actions → Mark unread** or **Mark read** changes read state.
  Right-click or long-press a task row for the same actions.
- **Mark unread from here**, the eye icon on a reply, marks the task unread from
  that reply on.
- **Mark all read** beside the filter count marks every listed task.

Codex reading replies through `list_messages` doesn't mark tasks read.

### Archive tasks

Archiving stops pending work and discards queued messages after confirmation.
Undo restores the task but can't recover that work.

Under **All projects**, **Archive completed** and **Archive all** in a project's
menu ignore search and filters.

The service also tries to archive the provider session and any Codex child
sessions. Sending a message to an archived task reopens it.

After an hour, the service unpins archived tasks and removes their isolated
worktrees unless they have uncommitted changes or a command may still be
running. It keeps the branch. The next message recreates a removed worktree.

In **Projects**, choose **View archived tasks** for the main checkout to see
tasks across chats and worktrees. If the main checkout isn't listed, check the
worktree's own archive or **Other archived tasks**. With no selection, actions
apply to the entire archive.

### Undo and redo

Undo reverses your recent changes in the panel, up to the last 20.

| Keys                                | Action |
| ----------------------------------- | ------ |
| Cmd+Z or Ctrl+Z                     | Undo   |
| Shift+Cmd+Z, Shift+Ctrl+Z or Ctrl+Y | Redo   |

You can undo these changes:

- Archiving, unarchiving and renaming tasks.
- Pinning, unpinning and moving pinned tasks.
- Marking tasks read or unread, including **Mark unread from here** and **Mark
  all read**. Undo puts back each task's **New** divider.
- Removing, clearing, editing and reordering queued messages.
- Adding, renaming and removing projects. Undo can't restore a parent approval,
  a missing folder's approval or deleted tasks.
- Changing the composer's model or reasoning. Undo restores the previous default
  and updates the selection in the composer if the profile and choice haven't
  changed.
- Marking a file viewed in Changes.

Limits:

- Text fields, open dialogs and the Settings page keep their own undo.
- The history lasts while the panel is open, including after you switch project
  or conversation.
- Undoing a queued message's removal pauses the queue if the task isn't working.

Sending, steering, interrupting, resuming a queue, answering requests, raising
budgets and deleting can't be undone.

### Create and rename tasks

**New task** and **Advanced task…** are on the split button, or in **Panel
actions** on narrow panels. In a thread panel, new tasks belong to that
conversation.

To switch checkouts in **New task**, click the project or branch below the
message. For an unlisted repository under an approved parent folder, enter its
full path in **Advanced task → Project**.

Selecting a profile resets the new task’s model, reasoning and permissions to
that profile’s defaults. A permission change applies only to the current task.

#### Choose a model

Pick a Codex model to run the task on Codex, even if Claude is your default.

- **Composer:** Model and reasoning choices become profile defaults. If a save
  fails, you can still start the task with your choice. The **Default** at the
  top of the model menu clears the profile's model and uses your default
  provider. A provider's own **Default** runs that provider's default model.
- **Advanced task:** Leave the model blank to use the profile's model when it
  applies. To choose a provider for a custom model, enter a tag like
  `codex:my-model`.

#### Choose a speed

If a model offers faster [speeds](configuration.md#speed), pick one with the
bolts in the model menu or **Advanced task**. To change it later, hover over the
settings below the composer, or use **Speed** on the task's **Worker** page in
Claude Code. Changes apply from the next turn.

#### Task options

**More options…** opens **Advanced task** with your message and selections,
where you can set the workspace, revision, approval decision maker, Bash sandbox
and budgets without changing saved defaults.

To rename a task, click its title in the inspector.

### Edit settings

**Settings** opens a full-width page with **Back to Tasks**. Each provider has
its own section under **Providers** with its permission choice, session
restrictions and managed policy. See [Configuration](configuration.md) for
permission and approval defaults.

**Inherit** shows the model or reasoning level the row will use when known. See
[Model and reasoning defaults](configuration.md#model-and-reasoning-defaults).

Search settings by section name, label, description, setting path or choice.
Press `/` to start searching. Related words also work, so “timeout” finds
Runtime limit. **Save** includes changes outside the current results.

Use **Import and export** to save, copy or import your defaults as JSON. Save
your settings changes first. If copying fails, select and copy the text shown in
the panel. For exported settings and file locations, see
[Copy settings between computers](configuration.md#copy-settings-between-computers).

Tabs, drafts, answers, reading positions and viewed files last for the panel
session. Open dialogs and their drafts also survive a reload. See
[State and persistence](panel-architecture.md#state-and-persistence) for what
each host keeps.

## Chat tab

The inspector offers Chat, Activity, Changes and Details. Chat shows requests,
follow-ups, worker messages, replies and turn outcomes. Reports the worker sends
to Codex appear in Activity only. Worker and parent-agent text renders as
[Markdown](../src/panel/features/file-preview/README.md#markdown), and your text
shows as typed. Workers link the workspace files they mention, and a link opens
the file in Codex's viewer where
[the host can open files](host-capabilities.md#opening-files).

Chat shows the name and time of each recorded child agent launch. Active
children stay pinned above the composer and any plan. Two or more share a card.
Expand a child to read its tools, messages and result. Finished, failed and
interrupted children move into history. If the parent turn ends without a
recorded outcome for a child, its card shows **Outcome not reported**.

In **New task**, **Advanced task** or a follow-up, choose **Attach files**, drop
files onto the message or paste a file or screenshot. A message takes
[up to 20 files](mcp-reference.md#attachments) totaling 50 MiB. Select a chip to
preview text and images before sending.

Turn outcomes show duration, estimated cost and time. Their actions copy the
response, ask Codex about it or open that turn's activity.

A worker's [plan](mcp-reference.md#worker-plans) shows as a card above the
working status until it finishes or its turn ends, then stays in Chat as a
collapsed row. After you message the worker mid-turn, the card reads **Plan from
before your last message** until the worker updates it.

A worker's [wrap-up](mcp-reference.md#worker-wrap-ups) shows in a box under its
reply: a recap, then any question with buttons that answer it. A reply button
sends its label as your message. Buttons show on the latest turn until you or
Codex send the next message. A worker that can't go on until you answer marks
the task **Needs input** until that message.

[Visuals](mcp-reference.md#worker-visuals) a worker shows, such as charts,
diagrams and images, show in Chat in the panel's theme.

| Composer action                   | Behavior                                               |
| --------------------------------- | ------------------------------------------------------ |
| Enter                             | Start an idle task's next turn, or steer during a run. |
| Cmd/Ctrl+Enter during a run       | Queue a later turn.                                    |
| Shift+Enter                       | Insert a newline.                                      |
| `/` at the start of a message     | List the task's commands. Enter or Tab completes one.  |
| Waiting for a question/permission | Messages can only be queued.                           |

If a send fails, your message stays in the composer with the error. Unless the
service confirms that it rejected the message, the error says delivery could not
be confirmed. This covers lost responses and 30 seconds without confirmation,
after which the panel stops waiting. The service may still accept the message.
Sending the same text again from the same panel reuses the original request, so
it can't create a duplicate. A late confirmation clears the text only if you
haven’t edited it. After a reload, check Chat before resending. See
[Retrying message sends](mcp-reference.md#retrying-message-sends) for the
service rules.

### Steering, queues and budgets

- **Steer** sends a queued message into the current turn after its next tool
  call. It is unavailable while the worker waits for input or for an earlier
  steer.
- A pending steer offers **Interrupt and send now**. An unconsumed steer stays
  at the front of the queue.
- Queued messages offer **Edit** and **Remove**. Reorder them by dragging, or
  with Alt+Up and Alt+Down on a focused message. See
  [Undo and redo](#undo-and-redo) to reverse these changes.
- A paused queue offers **Resume** and **Clear**. Sending the next message also
  resumes an ordinary pause. For a
  [Codex crash](task-continuation.md#resolve-uncertain-messages-and-codex-crashes),
  use **Retry turn**.
- A task holds at most 10 waiting messages, queued or steered.
- A slash command runs in its own turn in the current session. Steering a
  command puts it at the front of the queue. It fails if the session is missing.
- In Codex, use `/compact` without arguments or `/<skill-name>` with optional
  instructions. Skills must be enabled for the workspace and have a unique name
  that Codex hasn't reserved.
- Claude supports skills, plugin commands and verified built-ins. Both providers
  omit unsupported built-ins from autocomplete. Added or removed skills can take
  up to 5 minutes to update.
- When a budget runs out, Chat shows the cost and runtime limits in a warning.
  **Apply** saves a higher limit without sending a message. Limits can only
  increase.

When Claude reports cache usage, the timer estimates how long the prompt cache
stays warm. A follow-up may reuse cached input. The context meter shows how full
the context window was after the latest response, with a breakdown in its
tooltip.

### Questions and permissions

Questions appear as inline cards with single or multiple choices, custom
answers, skips and **Respond**. Unsent answers survive switching tasks until
reload.

Permission requests show their full payload in Chat, laid out like Activity
details, with commands formatted as code. MCP tool requests from either provider
show one field per argument. Add an optional message, then choose **Deny** or
**Approve**. Requests default to deny.

### Reading position

Chat and Activity follow new content while you are at the end. Scroll up to hold
your place.

## Activity timeline

Codex Activity orders events by native time when available and by receipt time
otherwise. Claude Activity follows SDK delivery order. Tool and operation rows
stay at their start as results arrive. Activity groups related hooks, background
work, streamed responses and routine updates. Messages, failures and lifecycle
changes have their own rows.

- Worker and parent-agent text renders as Markdown, as in Chat. Your messages
  and tool output show as written.
- Activity shows when each child agent starts, finishes, or is interrupted.
  Child messages and tool calls appear on branches labeled with the child’s name
  when available. A Claude child is named by its task description.
- Codex shows the path of each image it views or generates, and public reasoning
  summaries. Shell rows show the last lines of output. Commands that read, list
  or search files omit output by default. With full events enabled, successful
  reads show output in **Debug details**.
- File tool rows show the path and options. Successful results show "File
  content isn't stored." The **Changes** tab shows the edits, and tasks run with
  full events also show file contents.
- Codex MCP rows show an excerpt of the result. Activity leaves out credentials,
  payloads and large or structured values, and shows `[omitted]` where it
  removed text.
- **Debug details** shows an event's readable content, metadata and event data
  JSON. Tasks run with [full events](configuration.md#environment-variables)
  also show the original Claude response. Objects and arrays below the second
  level start folded.

Choose **View activity** on a Chat outcome to jump to that turn. When Activity
needs the turn’s history, it loads it under **Showing activity for turn n**.
Choose **Show latest activity** to return. Each turn spans the events after the
previous closing status through its own, including queued messages.

The latest view keeps the most recent 200 events and counts earlier ones in a
trimmed-history note. `list_events` returns the full history.

## Changes tab

Changes shows the task's recorded tool edits. It refreshes when the task's
status or turn changes, when you open a stale tab, or when you choose **Refresh
changes**.

**Whole task** is the default. **This turn** appears after several turns and
shows the latest turn's edits. Failed and interrupted turns keep their recorded
edits.

### Change comparisons

Changes shows net diffs, so a reverted file drops out. Committing files,
removing a worktree or deleting its branch keeps the recorded diff.

- Files edited by a command have a **command** tag.
- A file with an unrecorded edit shows **An edit to this file wasn't recorded.**
  without a diff.
- When the service couldn't capture a command's changed paths, the tab shows
  **Some changes made by commands weren't recorded.**
- For Claude in a folder without Git, the tab says edits made by commands may be
  missing after any command, and `git init` records them from the next turn.

See [Recording limits](mcp-reference.md#recording-limits) for the edits each
worker can capture.

### Diffs and file previews

Expand a file to read its diff, or open **Preview** for format-specific views.
Previews show the file as it is now, including later edits by others. See
[file previews](../src/panel/features/file-preview/README.md#large-content) for
supported formats and size limits.

**Viewed** marks a file read and collapses it. A later change to the file makes
it unread again. **Preview all** starts at the first unviewed file, and marking
a file viewed in the preview moves to the next one.

With two or more files, **Files** opens a file tree for jumping between diffs.

**File preview options → Wrap lines** wraps source and diff lines. **Open**
shows the file in Codex's viewer, where
[the host can open files](host-capabilities.md#opening-files). **Ask Codex about
this file** opens the [handoff flow](#handoff-and-deletion).

### Worktree actions

Worktree headers show the branch and path, with copyable checkout, diff and push
commands.

- **Remove worktree** keeps the branch and asks before discarding uncommitted
  changes.
- **Delete local branch** asks separately after removal. Remote branches stay.

These actions are disabled while the task works or while change reads are
loading or failed. A later message recreates the worktree from its branch, or
from the base commit if the branch was deleted. The panel never applies or
pushes changes.

## Plan usage

Turn on **Settings > Appearance > Plan usage meter** to see the percentage used
in the most-used quota window. In a task, the meter shows that worker's account.
Open the meter to refresh it and see each window and reset time.

Codex does not report per-task cost.

## Pending worker updates

In thread mode, the header counts worker updates Codex hasn't seen: turn
replies, failed turns, budget stops, blocked wrap-ups and questions or
permission requests routed to Codex. The count turns the warning color while a
worker waits for an answer. Codex sees an update when it reads it with
`list_messages`, or a reply with `get_message`. Archived and deleted tasks don't
count.

Select the count to review the updates by task. **Send to Codex** sends the
checked ones in one message, and they stay counted until Codex reads them.
**Mark seen** stops counting them without telling Codex.

## Handoff and deletion

**Bring to Codex** prepares an editable message with the latest reply and
pointers to the message and change tools. In thread mode, **Ask Codex about this
reply** and **Ask Codex about this file** prepare the same kind of message for
the selected reply or file, with an excerpt and the identifiers needed to read
the rest.

Nothing sends until you submit. Hosts without message delivery offer the text to
copy instead.

**Task actions → Delete task** stops pending work and removes task history,
requests, recorded edits, the isolated worktree and its local branch. Project
files and remote branches stay intact.

- Turn on **Also delete the agent task** to remove provider sessions. The
  service must verify every recorded session in the selection. If session
  cleanup fails, the local task stays for retry.
- For Codex, review the root and listed children. Confirmation also covers
  children added before Codex finishes deleting the tree. Deleting the tree also
  removes its generated images. If the list changes before the final check,
  review it again. If another client holds a writer, release it there and retry.
- Folder removal includes all contents. If a listed resource changes, refresh
  the removal list and review it again before deleting.
- If the original checkout is missing or a worktree is outside the managed
  folder, the worktree and its local branch stay.
- A later cleanup failure can leave earlier resources removed. On retry, the
  dialog labels a session the provider confirms is gone as **Provider session
  already removed** and counts only the remaining resources.

## Transport

The panel updates as the service reports changes. The header shows connection
status only when there is a problem. While a
[plugin update](task-continuation.md#updates-and-service-handoff) waits for
running turns to finish, the header shows **Updating…**. Changes has
[its own refresh rules](#changes-tab).

See [Panel network access](host-capabilities.md#panel-network-access) for how
each host connects and [Local development](development.md#what-reloads-when) for
applying source changes.
