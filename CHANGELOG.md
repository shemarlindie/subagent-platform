# Changelog

Each release's notes come from its section here. The release workflow fails
without one. Write for users: what changed, and anything to do by hand.

## 0.21.0-rc.2

### Breaking changes

- Reload chats that are still open after the update. They can't use the new
  service (#507, #536).
- Codex tasks need Codex CLI 0.173.0 or later (#525).
- If you call the MCP tools yourself (#507, #513, #521, #532, #535, #536):
  - Replace `remove_queued_message` with `remove_queued_messages`, and
    `get_message` with `list_messages` and its `message_id`.
  - Choose tasks in `list_tasks` with `scope` instead of `conversation_id`.
    `start_task` no longer takes `conversation_id` or `approval_mode`.
  - Change cost limits with `update_budget` instead of `send_message`.
  - `get_settings` now returns only `schema` and `values`.

### Manage tasks in chat

Ask your agent in Claude Code or Codex. See
[Ask in chat](https://github.com/shemarlindie/subagent-platform/blob/main/docs/panel-guide.md#ask-in-chat)
for examples.

- Ask what needs you or what you missed in the work a chat delegated (#520).
- Follow all of a chat's tasks at once. Claude Code wakes the chat when a task
  finishes, fails, or needs you (#525).
- Find and count earlier tasks from the chat, its project, or all your projects
  (#506, #512, #536).
- Stop, archive, and restore tasks (#515, #518).
- Delete tasks. You always confirm first (#527).
- Find out why a task stopped, then resume it (#526).
- Edit, move, remove, and restore queued messages, and change the speed of the
  next turn (#521).
- Rename and pin tasks, and mark them read or unread (#528).
- Raise or remove a task's cost limit (#513, #532).
- Check how much of your Codex and Claude plans is left, how long tasks ran, and
  Claude's estimated cost (#514, #519).

Tools now have readable names in both apps. Codex may ask before your agent
deletes tasks or changes a cost limit (#530).

To load fewer tools, turn off **Additional chat tools** under **Settings** >
**Chat and approvals**. Agents can still start, follow, steer, stop, find, and
archive tasks (#537).

### Claude Code panel

- Choose whether to resend a message that Codex may already have received
  (#536).

### Fixes

- Codex hid the tools for following tasks and changing cost limits in
  0.21.0-rc.1 (#535).
- Tasks started together in one project could fail while creating their
  worktrees (#522).
- Deleting from the archive could remove a task that was restored elsewhere
  (#517).
- Error messages say what went wrong and what to do next (#529, #531).
- **Settings** could show a blank speed or lose an edit while models loaded
  (#504).
- **Mark read** and **Mark all read** no longer cover replies that arrive after
  you click (#528).
- Undo in the Codex panel no longer reverses queue changes made in chat (#521).
- A refused queue action keeps its error on screen (#526).
- The Claude usage meter shows when a refresh failed and clears when you switch
  accounts. The Codex meter retries a failed first read (#514).

## 0.20.0

### Project access

- Grant lasting access to a new project folder in chat. With **Parent agent**
  selected, the parent can grant that access with your consent (#498).

### Plugins

- Both plugins dropped the host name from their display names. Copied
  diagnostics now distinguish the standalone console from Codex (#470).

### Fixes

- Late project updates could overwrite early edits in **Advanced task**. Closing
  Claude Code could lose the last edit to a draft (#486, #488, #496).
- A send confirmation no longer clears newer edits. Deleting a task also clears
  unsent replies saved in the browser (#472, #477).
- Claude keeps queued prompts it cancelled before starting them. Failed worker
  setup no longer drops unsent input (#478, #479).
- Archiving skips tasks that receive messages while stopping. Refreshing the
  archive can no longer add tasks to a pending deletion (#487, #493).
- Deletion leaves Git resources alone if the project path now points to a
  different checkout (#485).
- **Activity** shows plan edits even when the completed step count stays the
  same. After a restart, **View activity** opens the interrupted turn (#480,
  #481).
- Refreshing models no longer leaves **Allow and start** unresponsive (#490).
- Importing malformed settings no longer resets saved preferences. **New task**
  shows the effective model and reasoning when policy limits your choices
  (#483).
- In Claude Desktop, **Task** stays at the bottom as replies arrive. Use
  **Conversation** at the end of a full message to return to the same turn
  (#500).
- In Codex, settings no longer shift when a turn ends with the composer
  collapsed (#499).
- Codex stops before sending your prompt if the worker connects to a different
  Codex home than the one you reviewed (#475).
- Reconnecting after an update no longer accepts an incompatible service (#476).
- The console could show **Connected** while missing updates after a failed
  first read. Cancelling a message poll no longer marks later replies as read
  (#482, #484).
- File previews and visuals now reject changes detected during a read (#469,
  #485).

## 0.19.1

### Fixes

- Claude now shares project approval and your MCP server choice across the main
  checkout and its linked worktrees. Worktrees with their own approval keep it
  (#466).

## 0.19.0

### Breaking changes

- **Isolated worktree** now requires a commit even when set as the default.
  Choose **Project folder** to work without one (#461).
- Reconnect MCP clients. Replace `submit_input` with `respond` using the `type`
  and IDs from `pending_response` (#463).

### Project approvals

- Approve projects in chat. With **Parent agent** approval, the parent can save
  folder trust and allow future MCP servers for tasks it started (#463, #464).

### Fixes

- **New task** no longer changes model or reasoning defaults (#460).
- Model choices appear before project approval and survive failed refreshes
  (#462).
- Git refreshes no longer delay Chat or Activity (#461).

## 0.18.0

### Breaking changes

Update both plugins together if you use both. Reconnect MCP clients to refresh
their tools. If you may need to downgrade, back up the database before updating
(#443, #450).

- Each reply now lists the files the worker reported changing and the lines
  added or removed. This replaces the **Changes** view. The upgrade drops stored
  patches. Use Git in the task workspace to inspect diffs or remove worktrees
  and branches manually (#443).
- Tasks no longer have a time limit. The upgrade clears saved runtime limits
  (#450).
- For MCP integrations, replace `get_changes` and `get_changed_file` with
  `list_messages` or `get_message` for summaries and `get_task` for the
  workspace. Omit `max_runtime_minutes` even when null. `budget_raised_for_turn`
  now holds a turn number (#443, #450).

### Projects

- Claude Code can delegate to several projects in one chat. In both apps, filter
  tasks by project and see how many tasks elsewhere need your input (#428,
  #438).
- Review project settings before a worker can run startup commands. Manage
  approvals in **Settings > Providers**. If a destination needs access, the
  Codex panel shows the folder and keeps your draft while you approve it (#440,
  #441).
- If you still use the old data folder, choose **How to migrate** in the panel
  for instructions. This update leaves your files in place (#442).

### Chat

- In Codex, open a running child agent’s preview to read its history. It stays
  open when the agent finishes and moves into the conversation. Opening **Plan**
  collapses **Agents** and vice versa (#456, #457, #458).
- Both apps group consecutive messages and tool calls and distinguish a failed
  tool call from a failed task (#458).
- In Codex, question buttons stay in place as you move between prompts. The
  arrows in **New task** are easier to see (#429, #452).
- In Claude Code, replies show the time once, beside the reply actions (#444).

### Fixes

- Codex no longer approves a whole repository when a task requests an invalid
  subfolder (#437).
- Both apps keep local matches visible and show **Searching…** while checking
  older tasks (#445).
- In Codex, refreshes no longer undo pins, archive or read status, or **Wrap
  lines**. Undo steps through quick title and queue edits in order (#433, #434,
  #435, #436).
- The Codex task list jumps less as it loads, and rows no longer peek above
  group headers. Resizing keeps your place in Chat and Activity. The **Needs
  you** scrollbar stays clear of buttons (#430, #453, #454, #455).
- When raising a cost limit, the panel flags amounts that would still leave the
  task blocked (#450).

## 0.17.1

### Plugin details

- Both plugins have a new description in the plugin list, on npm, and in
  **Settings > About** (#425, #426).
- In Claude Code, `/plugin` now shows the plugin's display name, its author, and
  a link to its homepage. **Settings > About** shows its name and description at
  the top (#425).

## 0.17.0

### Claude Code plugin

- Use Subagent Platform in Claude Code. Claude can hand work to Codex, and you
  can follow, steer and review it in the Delegated Work panel beside the chat.
  To add it, follow
  [Install](https://github.com/shemarlindie/subagent-platform/blob/main/README.md#install)
  (#363, #415).
- Previews above the composer and in the chat show what a task is doing. Click
  one to open the task, or mark it as read from there (#414, #421).
- Claude Code and Codex share your tasks and projects, and each app saves its
  own default provider and profile models. Your current profile models carry
  over to both (#418).

### Windows (experimental)

- Run the service and workers in a WSL2 distro while Codex and Claude Code stay
  on Windows. Choose the distro in **Settings > Runtime > Runs in**, then
  restart both apps. See
  [WSL2](https://github.com/shemarlindie/subagent-platform/blob/main/docs/wsl.md)
  for setup and limits (#395).

### Sign-in

- When Claude or Codex is signed out, the task form and **Settings > About** say
  so and show the command that fixes it. Before, a Claude task started and then
  failed (#415, #422).
- Codex tasks can use a model provider that needs no OpenAI sign-in (#422).

### Panel

- A task whose project you removed now has an **Add project** button. Its
  waiting messages stay queued until you add the project and resume (#419).

### Performance

- The New task form opens faster for Codex when you return to a recent project
  (#416).

### Fixes

- Changing a project's Codex folder trust updates its models and speeds right
  away. Before, it could take five minutes (#420).
- Recreating a task's worktree no longer removes Git's records of other
  worktrees it can't reach (#395).

## 0.16.0

### Breaking changes

- Claude tasks now need Claude Code 2.1.352 or later, up from 2.1.324. Older
  versions can't start tasks, and the panel shows how to update (#404).
- The Claude setting **Load settings files** is now **Use Claude Code
  settings**, and its key changes from `settings_files` to
  `claude_code_settings`. Saved settings and existing tasks carry over. Imports
  skip the old key, so if you turned the setting off and import an older export,
  turn it off again (#409).

### Task speed

- Run tasks at a faster speed, such as Fast on Claude or Fast and Ultrafast on
  Codex. Choose it in the model menu, change it for an existing task below the
  composer, or ask for it in chat. Faster speeds cost more, and the panel shows
  only those your model and account offer (#407).
- Set a default speed for each provider in Settings. Until you do, new tasks
  follow your own Codex or Claude Code settings, so a Fast setting there now
  applies to tasks too. See
  [Speed](https://github.com/shemarlindie/subagent-platform/blob/main/docs/configuration.md#speed)
  (#403, #407).

### Windows (experimental)

- Run Claude and Codex workers on Windows, on x64 and ARM64. The service finds
  WinGet and npm installs of both, and accepts drive and UNC project paths
  (#390).
- When Codex has no sandbox on your PC, a warning in Settings and the task forms
  offers **Set up sandbox**, which runs Codex's own setup. See
  [Windows](https://github.com/shemarlindie/subagent-platform/blob/main/docs/codex-cli.md#windows)
  for what it changes and how to undo it (#390, #394).
- Claude's **Bash sandbox** can't be turned on when Claude Code reports that it
  isn't available (#390).
- **Browse…** opens the folder picker in front of other windows (#401).

### Codex workers

- Tasks follow the features you turn on or off in your Codex settings, and
  Codex's own defaults for the rest. A few stay off, such as goals and memories
  (#403).
- Tasks follow the `developer_instructions` in your Codex configuration (#400).
- The Default entry in the model menu shows which model your settings or managed
  policy choose (#407).

### Claude workers

- **Settings > About** offers upgrade commands for Claude Code installed with
  apt, dnf or apk (#399).
- More commands that can't run in a task, such as `/design`, now say why (#402).

### Panel

- Tasks that need attention show the pending question, permission request or
  rate limit pause in the task list (#373).
- Status dots are the same size throughout the panel, and icons have a
  consistent stroke width (#366, #369).

### Performance

- Large attachments send faster (#383).

### Fixes

- The first tool call after an update no longer fails when the old service is
  shutting down (#367).
- On macOS, startup recognizes its own running service when apps and terminals
  use different languages. This can take effect only after that service restarts
  (#405).
- Clicking **New task** while a task link is still loading no longer closes the
  composer (#401).
- Buttons keep keyboard focus while they work, including in dialogs, Settings
  and Changes (#410, #411).
- The Settings menu and provider sections stay in place while loading (#397).
- Worker notices show commands and paths in monospace, and long paths wrap
  (#374).

## 0.15.0

### Codex workers

- Images a Codex worker views appear in Chat as thumbnails, including ones in
  temporary folders. Open one to step through the row, zoom, pan or download it.
  An image that can't be shown says why (#356).

### Panel

- Search model menus by provider, company or product name. "openai" lists every
  Codex model and "anthropic" every Claude model (#353).

### Fixes

- Connection errors in the panel no longer call it "the console" (#355).

## 0.14.0

### Switching from Subagent Extension for Codex

- This is the first release of **Subagent Platform for Codex**, with the plugin
  ID `subagent-platform@shemarlindie`. It replaces Subagent Extension for Codex,
  whose last release was 0.13.0. To switch, follow
  [Switch to Subagent Platform for Codex](https://github.com/shemarlindie/subagent-platform/blob/main/MIGRATING.md#switch-to-subagent-platform-for-codex).
  Your tasks, settings, attachments and worktrees carry over (#351).
- The new plugin reads only environment variables that start with
  `SUBAGENT_PLATFORM_`. Rename any that start with
  `SUBAGENT_EXTENSION_FOR_CODEX_` (#351).

## 0.13.0

### Breaking changes

- The supported Codex CLI for installing the extension is now 0.172.0 or later,
  up from 0.162.1. Update the CLI before you update the extension (#244).
- Agent tools refuse fields they don't know and name them in the error. Before,
  they ignored them, so a misspelled option could start a task without a limit
  or role the agent asked for. Correct any saved prompts or scripts that pass
  unknown fields (#326, #328).
- Visuals that workers showed in earlier versions no longer render in Chat,
  which shows a note in their place (#294).

### Deprecated

- Environment variables that start with `SUBAGENT_EXTENSION_FOR_CODEX_` still
  work, but a later release will remove them. If you set any, rename them to
  start with `SUBAGENT_PLATFORM_` (#217).

### New name

- This extension is now Subagent Platform for Codex. The panel shows a notice
  that links to the steps in
  [Switch to Subagent Platform for Codex](https://github.com/shemarlindie/subagent-platform/blob/main/MIGRATING.md#switch-to-subagent-platform-for-codex).
  Your tasks and settings carry over. If both plugins are installed, the panel
  warns you to uninstall the old one (#349).
- The GitHub repository moved to `shemarlindie/subagent-platform`. Marketplaces
  added under the old name keep updating (#349).
- New installs keep their data in `~/.local/share/subagent-platform`. An
  existing data directory stays where it is and still works (#217).

### Codex workers

- Delegate tasks to Codex as well as Claude on macOS and Linux. Install Codex
  CLI 0.172.0 or later and sign in with `codex login`, then choose a Codex model
  in the task form or ask for a Codex worker in chat. Claude stays the default.
  See
  [Codex worker](https://github.com/shemarlindie/subagent-platform/blob/main/docs/codex-cli.md)
  (#244).
- Steer a running turn, answer approvals, run `/compact` and workspace skills,
  and follow child agents, edits and usage in the panel, as with Claude (#244).
- Images that Codex workers generate appear in Chat, where you can download or
  open them (#293, #294).

### Claude workers

- Claude's child agents appear in Chat and Activity, with their status, messages
  and results (#275, #276, #286).
- Web searches in Activity show the query, a summary and the pages found (#282).
- When Auto mode can't check a tool call, the panel asks you. Before, Claude
  Code refused the call (#348).

### Chat and composer

- Long conversations open faster. Chat loads one page of messages and gets more
  as you scroll, and an unread task opens at its **New** divider (#305, #310).
- Unsent messages, open dialogs and their drafts survive a Codex panel reload
  (#297, #304).
- Messages and new tasks sent while files are still loading go out once the
  files are ready (#325).
- Workers create visuals as HTML, SVG, PNG or JPEG files of up to 50 MB, kept
  outside your repository. Image visuals download as images (#294).
- Messages from the parent agent show **Copy message** and their sent time
  (#269).
- Hover over or focus a cut-off queued message or Activity command to read more
  of it (#301, #303).

### Tasks and projects

- Pin tasks to the top of the list, and drag them or press Alt+Up or Alt+Down to
  reorder them (#302).
- Archive or delete a task that's still working. The panel lists what will stop
  and asks first (#306, #311).
- Archived tasks keep their worktree, files and pin for an hour, so undoing
  within that time restores them (#312).
- An open task that's archived says so and offers **Unarchive** (#309).
- Tasks from linked Git worktrees share one project group and archive. Worktrees
  use the approval you gave the main checkout (#332).
- Removing a project shows which checkouts keep access, and asks separately
  before discarding uncommitted edits (#337).

### Panel and settings

- Claude and Codex each have their own section under **Settings > Providers**
  (#296).
- Search in every model picker by name, ID or description (#291).
- Notices and permission requests have a clearer, more compact layout (#265,
  #334).
- Long task descriptions in Details start at three lines, with **Show more**
  (#267).

### Performance

- Large task lists open, refresh, search and scroll faster. Completed tasks
  you've read load 25 per project at a time (#307, #308, #313, #314, #317).
- Updates that change the database start sooner, because the backup before them
  is much faster. Backups also take about a seventh of the disk space (#315,
  #316).
- Hidden panels stop checking for updates until you return (#338).

### Fixes

- A follow-up is no longer lost when a turn fails to start or the service
  restarts before the worker gets it (#277, #283).
- A Claude follow-up keeps its session when its transcript can't be read for a
  moment. Before, it started a new session and lost the conversation (#280).
- Claude workers no longer fail to update their plan by calling the tool under
  the wrong name (#212).
- Reviewers and researchers no longer offer to apply their own findings (#270).
- The new task form's **Start** button stays on while the panel rereads a
  project's workers (#259).
- On a narrow panel, opening the task list keeps the open task loaded, and
  changing project or conversation keeps the list open (#329, #333).
- The panel recovers when its first reads fail. Before, it could stay empty
  (#331).
- Services that start at the same moment no longer crash over a leftover lock
  file (#327).
- New entries in an open Event data list stay collapsed (#268).
- Activity times use the same hour format as Chat (#344).
- The copied worktree command works for paths with spaces, and Settings search
  finds **Minimum CLI version** (#323).

## 0.12.0

### Attachments

- Attach any file type, by project reference or panel upload. Files that aren't
  images or documents reach the worker as binary files for it to open with its
  own tools, and their chips open in Codex's viewer (#188).
- Activity lists the attachments sent with the request and each follow-up, with
  their origin, size and summary. A title opens the attachment like its Chat
  chip (#205).

### Workers

- Tasks can run Claude Code's `/claude-approvals` command, which needs Claude
  Code 2.1.332 or later (#208).

### Panel

- Task list rows hide worker icons by default. Turn them on with **Worker icons
  in task list** under Settings > Appearance. Saved settings keep their current
  choice (#209).
- The Changes file preview puts the file name, step buttons and close button on
  one row, with the view tabs and file actions below (#203).

### Performance

- Changes shows the file list at once and reads each file's diff only when it
  opens. A failed read shows its error with **Retry** (#196).
- Checking for pending task updates stays fast in long conversations (#201).

### Fixes

- A reply draft in Chat grows right away after you switch tasks, switch from
  Activity to Chat or show a hidden panel. Before, it could stay frozen for up
  to 20 seconds (#197).
- Worker profiles' **Inherit** choices show the new default model and reasoning
  as soon as you change it, before saving (#204).
- Focus returns to the task count after a bulk action that finishes quickly
  (#206).

## 0.11.0

### Workers

- Claude workers can end a turn with a wrap-up: a short recap and, when the next
  move waits on someone, one question with reply buttons. A worker that can't go
  on marks the task **Needs input**, and an idle task row shows the open
  question. Codex reads the wrap-up through `list_tasks` and answers questions
  on turns it sent (#184).
- Workers keep a shorter, more current plan of at most 12 steps, and plan
  read-only research turns too (#182).
- Workers link the workspace files they mention. In Codex, those links in Chat
  and Activity open the file (#186).

### Visuals

- Download a visual as an HTML page, or as a PNG when it's one sized SVG, or
  copy its code from the menu in its corner. Each visual sits in a card that
  fits its content (#180).
- A `visual_guide` tool gives workers style rules, so charts, diagrams and
  mockups match the panel in light and dark themes. Visual text now matches
  Chat's size (#181).

### Chat and composer

- Choose, drop or paste local files into new tasks, Advanced task and
  follow-ups: text, images, PDFs and Office or OpenDocument files, up to 50 MiB
  per message. In Codex, a file chip opens the file in Codex's side panel
  (#185).

### Panel

- The Changes file preview has an **Open** action that opens the file in Codex
  (#186).

## 0.10.0

### Workers

- Claude workers show a step-by-step plan. An open plan sits above the composer
  and collapses to its current step, the task row shows its progress, such as
  3/7, and Chat keeps each finished plan as a row. Codex reads the plan through
  `get_task`, `list_tasks` and `list_messages` (#174, #176).
- Workers can show charts, diagrams and small interactive pages in Chat with the
  `show_visual` tool. Visuals follow the panel theme and can't reach the
  network. Codex sees each one as a `visual` line in `list_messages` (#178).
- Workers can no longer use Claude Code's `Artifact` tool, which publishes pages
  to claude.ai that Codex can't open (#177).

### Chat and composer

- Follow-up messages can carry attachments, like the request. `send_message` and
  `app_send_message` accept `attachments`, and Chat shows them under each
  message (#172).

### Panel

- Turn on **Settings → Appearance → Plan usage meter** to see your Claude plan
  usage in the panel header. Hover or tap it for each limit window's usage and
  reset time. It turns the warning color at 80% (#169).
- Task rows show Archive on hover or keyboard focus. On touch, long-press a row
  to archive it (#170).

## 0.9.0

### Chat and composer

- Chat keeps the answers to Claude's questions in the conversation (#154).
- Claude's working status stays visible above the composer while a reply streams
  (#164, #166).
- The composer separates run settings from usage indicators. Hover over the
  context ring to see the percentage (#159).

### Task list and inline view

- Tasks fit on one line with a status dot. Use **Needs attention** to find tasks
  waiting for input or a rate limit reset, and **Working** to find active and
  queued tasks (#156).
- Click a task in the inline view to open it directly. The inline view shows
  only nonzero counts (#161).

### Panel preferences

- **Wrap lines** remembers your choice separately for change and attachment
  previews (#163).
- Settings imports and exports now include panel preferences. If you previously
  hid worker icons, turn them off again in **Settings → Appearance** (#157).

### Fixes

- Reopening a hidden panel skips announcements for tasks created while it was
  hidden (#155).
- Dropdown search fields and footers have clearer backgrounds in both themes
  (#153, #162).
- Dev servers started in delegated sessions can choose their own port because
  the extension keeps its `PORT` out of those sessions (#160).

### Diagnostics

- Performance logs include panel view sizes alongside delivery times (#158).

## 0.8.0

### Breaking changes

- Block tool calls when the PreToolUse guard fails (#144). This requires Claude
  Code 2.1.324 or later. Update Claude Code before you update the extension.

### Features

- Archive Claude sessions with their tasks (#147)
- Warn when the claude.ai sign-in ends within 10 days (#146)
- Select tasks to archive or mark read in bulk (#142)

### Fixes

- Update context usage and its compaction note after compaction (#151)
- Title informational and lost-write rows and mark warnings (#150)
- Show hook heartbeats as a status, not a stuck tool row (#145)
- Lift menus, toasts and dialogs off the page (#143)

## 0.7.0

### Features

- Show context usage beside run settings (#138)
- Name the resolved default model, reasoning and permission mode (#137)

### Fixes

- Clean up compaction and command output in chat and activity (#139)

## 0.6.0

### Features

- Remove clean worktrees when archiving tasks (#131)

### Fixes

- Keep panels connected through plugin updates (#132)
- Archive tasks without waiting for worktree cleanup (#134)
- Make the panel more responsive while typing and as tasks update (#123, #125,
  #126, #128, #129)

## 0.5.0

### Features

- Run only supported built-in commands in tasks (#114)
- Run and suggest slash commands (#110)
- Show how long a task's prompt cache stays warm (#111)
- Scroll long message queues (#103)
- Limit queued messages and simplify undo (#101)
- Name worktrees and branches from the task title (#100)
- Start new tasks from thread panels (#99)
- Fill the sidebar icon while the task list is open (#97)
- Add user message actions (#85)

### Fixes

- Clarify the prompt cache tooltip (#116)
- Stop the prompt cache timer overstating how long it stays warm (#112)
- Stabilize and summarize removal previews (#107)
- Collapse thread composers by default (#106)
- Stop reduced motion painting entrance animations' first frame (#105)
- List the 5-hour rate-limit window before 7-day windows (#102)
- Keep the last task marked in the mobile task list (#98)
- Stop chat bouncing when the composer collapses (#96)
- Retain bottom pin when the composer collapses (#94)
- Keep the task list toggle on mobile (#93)
- Show model details in the collapsed composer (#92)
- Wrap composer details only when needed (#91)
- Keep read-only profiles from exiting plan mode (#82)
- Default new tasks to implementer (#83)
- Mute completed task checks (#81)
- Resume chat following when sending messages (#80)
- Swap queue and steer keyboard shortcuts (#79)

## 0.4.0

### Features

- Polish settings About and fix scroll leaks (#73)
- Follow the org's default model, reasoning cap and other policy (#71)
- Show the data directory in About (#69)
- Default the permission mode to auto (#68)
- Stream chat replies a paragraph at a time (#55)
- Let users hide the task list (#54)
- Refine worker profiles (#52)

### Fixes

- Move off a port held by another data directory's service (#72)
- Restore search scroll position as sections regrow (#56)

## 0.3.0

### Features

- Replace start_task context with task attachments (#47)
- Add an about section with claude upgrade guidance (#42)
- Remove task dependencies (#39)
- Return task summaries from list_tasks (#35)
- Refine session settings to match sdk options (#29)
- Respect org policy and explain what it changes (#21)

### Fixes

- Prevent duplicate activity rows (#50)
- Keep chat pinned through fast streaming replies (#49)
- Identify delegated sessions as the extension (#48)
- Review deletion targets and finish Claude session cleanup (#44)
- List models when the org policy fetch hangs (#26)
- Return plain errors from the stdio proxy (#25)
- Stop losing replies and error messages (#24)

## 0.2.0

### Features

- Support folders without Git or commits (#15)

### Fixes

- Let the host or browser save exports (#17)
- Stop reporting saved settings exports as failed (#18)
- Stop reduced motion delaying layout changes by a frame (#14)
- Keep upward scrolls from resuming follow (#10)

## 0.1.1

### Features

None

### Fixes

- Keep focus where it moved while a new task loads (#6)

## 0.1.0

First release, installed as a Codex plugin from this repository's marketplace.

- Install with
  `codex plugin marketplace add shemarlindie/subagent-extension-for-codex`, then
  `codex plugin add subagent-extension-for-codex@shemarlindie`.
