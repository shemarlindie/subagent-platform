# Panel architecture

The [React panel](react-panel.md) and [Claude Code mod](claude-code-mod.md)
share a controller, feature logic and [user workflows](panel-guide.md). Use this
guide for changes that affect either UI. Follow the renderer's guide for
components, layout and verification.

## Module boundaries

Shared panel code lives in `src/panel/`. Paths below are relative to it unless
they start with `src/`.

- `app/state/` owns navigation, scope, reads and actions.
- `features/` owns selectors, validation, labels and domain behavior. Keep these
  in React-free modules beside the feature.
- `shared/` holds stable cross-feature helpers and platform integrations.
- `transports/` defines the connection contract. Implement `Transport` and
  deliver `TransportEvents`. Keep HTTP and MCP envelopes out of views.
- Put functions and contracts also used by the service in
  `src/core/shared/<feature>/`. Follow the
  [import rules](architecture.md#import-rules).

## Change both panels

Share behavior in the controller and feature modules. Keep React, DOM and Claude
Code API calls in their respective renderers. The
[Claude Code pane](claude-code-mod.md#design-for-the-pane) leaves task creation
and steering to chat. Ask the user if a feature's scope is unclear. Note any
intentional differences in the pull request.

Try the first working interaction in both panels with the same fixture.
[Compare](ui-verification.md#drive-either-panel) the affected states side by
side.

## State ownership and component patterns

`Controller` owns scope and coordinates reads and actions. `ViewRefresh` runs
one view read at a time and drops stale views. `TaskDetailLoader` merges Chat
and Activity and reads turn history. `TaskSelection` tracks the current task and
tab so outdated reads cannot replace a newer selection.

Render from the current snapshot. Read changing values with
`controller.getSnapshot()` in action handlers. Keep scope checks in the
controller so late replies can't update a different selection. List rebuilt read
data in `READ_FIELDS` (`app/state/patch-state.ts`) so unchanged values keep
their references.

### New-task composer

The composer (`features/delegation/new-task/`) and the Advanced task dialog
share settings reads, task defaults, submission policy and task-start arguments.
Their read progress and retry logic live in
`features/delegation/delegate-reads.ts`. Both forms start with the default
worker profile and follow the same
[provider selection rules](configuration.md#provider-selection).

Each form omits `model` when the task inherits its model and `reasoning_effort`
when it inherits its reasoning level. The service preserves these choices
through project approval. If policy blocks an inherited model, the service falls
back to the worker’s default. If the user explicitly chose the same model, the
service rejects the request.

## Shared controls

Reuse the [React controls](react-panel.md#shared-controls) or
[mod controls](claude-code-mod.md#shared-controls-and-forms). Key repeated
controls by task or row ID so sorting and filtering preserve identity. Give icon
actions accessible names. Keep search text separate from the selection.

Keep unused icon assets and catalog entries for reuse in either panel.

Keep unsent input through refreshes. Apply the same validation and pending
checks to Enter and the submit button. Submit dialogs through
`controller.submit` to keep errors, busy state and the scope captured when the
dialog opened together. Only send messages or run the requested action after
submission.

## Layout stability

Prefer a single responsive layout across panel sizes. Add device-specific
controls, sizing or alternate layouts only when the usability benefit justifies
the additional complexity.

Keep controls in place across loading, success and failure. Reserve room for
changing content and show progress within existing space. Preserve reading
position when rows arrive or change size. Respect reduced motion.

## Loading and pending UI

Show progress beside the affected content. Keep navigation, labels and known
values visible. Disable only actions that depend on the pending read. If a
control has a value but can't be edited yet, disable it without a spinner. Show
errors and retries where the read failed.

## Page navigation

`app/navigation/pages.ts` defines each page's identity, availability and
retention. Navigate through the controller so its guards apply.

- Tasks and Settings are available in chat and global scope.
- Projects needs a connected, resolved global scope.
- Busy work and open modal dialogs block navigation.
- A host scope change into a chat moves a global-only page back to Tasks and
  invalidates stale dialogs.

## Undo

The React panel records undo history. The Claude Code pane runs the same actions
with history disabled.

Use `controller.undo` or the action context's `undo` for deliberate user edits.
Use `change` for a service mutation. It waits for earlier changes and counts
once the service confirms it. Use `record` for a change already made locally.
Capture values when the change starts. Steps call service tools or session
memory and report failures in plain language.

Set `toast` when a change removes something from view. List a bulk change's
`items` and give a `view` such as `taskView` when the label needs context.
Refresh independent reads when `undoRevision` changes. Exclude automatic changes
and actions that start work or reach the worker.

## State and persistence

The controller keeps session memory apart from view state that can survive a
reload.

- **Session memory:** `controller.session` (`app/state/session/`) holds per-task
  tabs, composer visibility, reading positions, question answers and new-task
  options. It lasts until the controller is replaced.
- **Panel settings:** display preferences such as worker icons are service
  settings under `panel`, so they import and export with the rest. Every update
  wait view carries them, and the controller keeps them in `panelSettings`. Add
  a new one as a leaf of that group and a row in the Appearance section. A
  setting changed only from its own control, such as a preview's **Wrap lines**,
  needs no row and saves through `controller.panelSettings`.

`app/state/persistence/` validates saved dialogs against freshly loaded projects
and tasks. Settings and task forms reload their data on restore or retry. See
[browser storage](react-panel.md#browser-storage) and
[mod storage](claude-code-mod.md#state-ownership-and-component-patterns) for
what survives a restart.

- Never save conversation IDs or authentication tokens as view state or drafts.
- Closing or submitting a dialog removes its saved descriptor. Settings stays
  open after saving and updates its draft baseline.
- Changing scope invalidates outstanding reads and closes stale dialogs. The
  panel never repeats a submitted mutation.

## Feature integration points

- **Chat** keeps file summaries with the turn that owns them. Both hosts use the
  display rules in `features/tasks/chat/files/`.
- **Unread** (`features/tasks/unread/`) owns read tracking. The service stores
  read state. The panel updates the list optimistically and reconciles on
  refresh. Chat records only content it has loaded and shown at the latest
  position. Keep reading position and the unread divider coordinated, so
  incoming events never move a reader through history or briefly mark an open
  task unread.
- **Chat:** browser-safe conversation functions in
  `src/core/shared/tasks/conversation/` serve both the service and the preview.
  Task actions own send, queue and interrupt. Transports deliver streamed drafts
  separately from stored messages. `DraftFollower` keeps completed streamed and
  task-list drafts shown until Chat holds the stored message, or until a Chat
  read that started later finds none, so a finished reply never disappears in
  between. A view's list and Chat come from one service snapshot, so the Chat in
  the view whose list ends a draft already counts as later.
- **Settings:** the form builds typed sections and rows from the service's
  inputs and unsaved values. Save only changed fields, preserve disabled budget
  amounts and keep section drafts during navigation and validation. Match search
  terms against metadata, including the schema's `keywords`, so editing a result
  keeps it in place.
