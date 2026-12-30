# Claude Code mod

Claude Code runs the [Delegated Work pane](../src/hosts/claude-code/mod/)
without React, a DOM or Node.js. The mod shares the
[controller and feature logic](panel-architecture.md) with the React panel. See
[how people use the pane](panel-guide.md) and
[service connections](architecture.md#runtime-boundaries).

## Design for the pane

Claude Desktop
[blocks MCP App tool calls](https://github.com/anthropics/claude-code/issues/106708)
and the terminal can't display MCP Apps. Both support mods. The mod API lacks
menus, popovers, tooltips and layout measurements. Desktop scrolls the whole
pane.

- Start and steer tasks in chat. Keep the pane focused on progress and
  decisions. Leave task creation, the composer and project management out of the
  pane.
- Show one labeled status dot per task. Put scope and pending questions under
  the title. Put navigation before long content and decisions after the
  evidence.
- Let users choose when to switch tasks or mark messages read. Keep drafts and
  confirmations with their targets. Use toasts for transitions and keep
  unresolved problems on the page.
- Prefer native controls and explicit submission. Before adding a custom control
  or workaround, explain the tradeoff to the user and suggest a simpler design
  or deferral.

## Claude Code API

Use `setTimeout` and `setInterval` with a callback and a delay in milliseconds.
The mod build maps them to `$.clock.after` and `$.clock.every`. Pass the
returned handle to `clearTimeout` or `clearInterval` to cancel it.

During `ui.render`,
[`$.ui.resolve(event)`](https://code.claude.com/docs/en/plugins/mods/interface)
provides the surface's elements. Claude Code supplies `h` and `Fragment`.
Drawing is synchronous, so `drawWith` in `ui/view.ts` holds the drawing's
elements and panel, and components read them through `view()` without props.
`ui/elements.ts` wraps host elements such as `Box`, `Text` and `Button`, and the
controls in `ui/` build on them.

Use type-only imports from `claude-code`. During `npm ci`,
[`prepare-mod-types.mjs`](../scripts/prepare-mod-types.mjs) loads
[Anthropic's declarations](https://github.com/anthropics/claude-code/blob/v2.1.358/mods/types/claude-code.d.ts)
from npm's cache or GitHub and verifies their SHA-256 digest. The plugin
declares its own state in [`types.d.ts`](../plugins/claude-code/types.d.ts).

The pinned types may include APIs missing from the minimum version in `engines`.

To update the types, change the tag and digest in `prepare-mod-types.mjs` and
the links to the tagged file. Check any API differences that affect the pane.
Run `npm run prepare` and `npm run typecheck`. Replace
`node_modules/.cache/claude-code.d.ts` with the minimum version's tagged file
and rerun `npm run typecheck`. Restore the pinned types with `npm run prepare`.

When raising the minimum version, compare its tagged file with the
[declarations Claude Code writes](https://code.claude.com/docs/en/plugins/mods/create#get-type-definitions-for-your-version)
to `.claude-plugin/types/claude-code/index.d.ts` inside the fixture plugin
(`.subagent-platform/dev-mod/`). Update `engines` in
`plugins/claude-code/.claude-plugin/plugin.json`. Update the
[README](../README.md#install) only if the plugin now needs a newer version than
it lists.

## Module boundaries

Paths below are relative to the mod unless they start with `src/`.

| Area            | Responsibility                                                       |
| --------------- | -------------------------------------------------------------------- |
| `register.tsx`  | Claude Code hooks, commands and the adapter for engine calls         |
| `panel-call.ts` | The pane key and calls to the private `panel_call` tool              |
| `runtime/`      | Panel lifetime, transport, storage and Chat reading position         |
| `app/`          | Choosing a page or dialog from controller state                      |
| `layout/`       | Page structure, scrolling, headers, footers and notices              |
| `features/`     | Feature views, drafts and pane-specific interactions                 |
| `ui/`           | Shared controls, layout primitives and access to the current drawing |

Keep private rows with their parent. Move a control to `ui/` when features share
its behavior and presentation.

Keep engine calls behind `runtime/host.ts` and service calls behind the
controller. Let `register.tsx` handle session changes and visibility. The panel
follows the full view only while the pane is open. Desktop previews share the
[update poll](architecture.md#context-and-result-delivery) and keep the
conversation's pin in `runtime/previews.ts`.

The floating shortcut receives pointer events through a
[client module](../plugins/claude-code/hooks/launcher.ts). It sends the open
action back to the mod. Keep `/delegated-work` available for keyboard access.

## State ownership and component patterns

Read `view().state` for the current drawing. Keep state according to how long it
needs to survive.

| What needs to survive                                           | Where to keep it                                                    |
| --------------------------------------------------------------- | ------------------------------------------------------------------- |
| A redraw, such as an open disclosure or a search query          | `view().local`                                                      |
| Leaving a task and returning, such as the selected tab or draft | `controller.session`, keyed by scope and ID                         |
| Reopening a saved dialog                                        | `controller.dialogs` and `dialogField`                              |
| A restart, for preferences the panel already persists           | The shared view-state adapters backed by `runtime/local-storage.ts` |

Prefix local keys by lifetime. `runtime/panel.ts` clears `page:` when the page
changes, `dialog:` when a dialog closes or changes kind, and `preview:` when the
task changes. Include a row ID for independent values. Closing the pane keeps
the panel alive.

Use `local.set` to save and redraw. After `local.hold` or
`controller.session.update`, call `host.redraw()` only when the display needs to
change. Use `liveTime` for a visible clock so updates stop when the user leaves
the page.

## Shared controls and forms

- Return the action's promise from button and menu handlers so the controller
  can report failures.
- Use `Action`, `IconAction` and `RowButton` for presses. Pass `disabled` to
  stop presses, since dimming alone leaves a button active. VS Code and mobile
  show only the label for buttons containing a `Box`. With a `Text` child alone,
  they show the text and use the label as the accessible name.
- Wrap an `IconAction` in `Tooltip` when its icon needs explaining. Only Desktop
  shows it, and only to a pointer, so the button's label must still name it.
- Use `Switch` for settings, `Checkbox` for selection or explicit consent and
  `Choice` for a list of values.
- Use `NavRow` for destinations. Set `immediate` for actions that stay on the
  page.
- Use `Disclosure` for expandable content. Pass expensive content as a function
  so closed sections do no work.

Use `Field` for text. Desktop keeps typed text until the mod draws a different
value, so `Field` sends a value only when it first appears or when the panel
changes the text. Save drafts without redrawing and read the latest value when
submitting. Add `redrawOn={hasText}` when a button needs to know whether the
field is empty. Apply searches on Enter or Search. Keep the draft separate from
the applied query.

## Page navigation and layout

Route pages in `app/app.tsx`. A modal dialog replaces the current page in
`app/dialog-page.tsx`. Use `Page` for a title and back action, `Frame` for a
custom header and `FormFooter` for dialog actions. Desktop scrolls the whole
page. The terminal scrolls the body independently. Keep controls in the page
flow.

Route task pages in `features/inspector/task-page.tsx`. The desk and
Conversation share Chat data. Use `local.reveal` to scroll a new action into
view, and anchor history pages to item IDs. `canOpenTask` keeps automatic opens
off a desk that waits for an answer. Conversation marks messages read only
through the cursor it displayed, as
[Read and unread tasks](panel-guide.md#read-and-unread-tasks) describes.

Give long labels room to shrink and keep actions visible. Let controls wrap or
stack with `Labeled` and `isRoomy()`. Use `isTerminal()` for differences in
rendering, such as whole-cell spacing. A narrow desktop pane still supports
graphical controls.

Desktop pagination uses row heights in `features/tasks/list-pages.ts`. Remeasure
them in a desktop capture after changing the list layout. Add lines under task
titles through `taskLines` so pagination counts them.

Use the host's spacing and color tokens. Reuse `Icon` with a terminal glyph and
artwork from `assets/icons/` when available. Use `motion` to respect reduced
motion. Use non-interactive SVGs for icons. Interactive frames can show a white
background in dark mode. Supply a text alternative in the terminal, which omits
SVGs.

## Loading and pending UI

For pane-only reads, call `local.load` with a key that identifies the result. It
reads once per key and redraws on completion. Show `Loading` or `Failure` in
place. Use `local.clear(prefix)` to retry related reads. Check the target before
applying a late result.

Paginate long lists and defer full file previews until opened. Claude Code
truncates drawing text after 100,000 UTF-16 code units and can drop later
controls. `ui/view.ts` budgets 95,000 to leave room. A drawing can also fail if
one SVG exceeds 131,072 characters or its images total more than 2 MiB decoded.
See [file and preview support](host-capabilities.md#claude-code).

## Build and verification

Start with [desktop captures](ui-verification.md#claude-code-pane-captures) for
layout changes. For interactive checks, use the
[dev host](development.md#panel-dev-host) for desktop or
[the fixture mod](development.md#choosing-a-development-tool) for the terminal.
Restart the terminal session after rebuilding. The
[project checks](development.md#checks) enforce import rules and keep
`dist/mod.js` within Claude Code's per-file limit of 1 MiB.

Run `claude plugin validate --strict` on a built plugin folder, such as
`release/claude-code` or `.subagent-platform/dev-mod`. For isolated probes, run
`claude plugin test <plugin-dir>` on a separate plugin. `host.log` writes to
Claude Code's debug log.

Use `npm run test:mod` for pane checks. It builds the mod and uses the Claude
Code CLI bundled with the Agent SDK. To try another version, set
`SUBAGENT_PLATFORM_CLAUDE_PATH` to its absolute path.

- `claude-code/testing` checks project filters and approvals, Conversation and
  deletion previews with a mock clock and stubbed panel calls.
- Search uses the fixture MCP server. Find the report and any drawing in
  `test-results/claude-code/`. For a
  [desktop replay](ui-verification.md#claude-code-pane-captures), run
  `npm run panel:capture -- --surface claude-code search`.
- CI checks scroll requests and follow notifications with the CLI and jsdom. To
  also check what stays visible as replies grow, run
  `npm run test:mod -- --desktop` locally. This needs Playwright Chromium and
  downloads the pinned renderer on first use.

For fields, type through a redraw and submit with Enter. For navigation, leave
and return with a draft or a pending read. Check terminal controls and graphical
rendering separately.

## Check in Claude Desktop

Renderer replay can't confirm focus, scrolling, prompts or session changes.
Check them in the Code tab before claiming support. Use the signed-in app, the
installed Claude Code CLI and a fresh folder under your private scratch
directory, since the app can keep chat history.

In a fresh shell at the repository root, set `scratch` to an existing absolute
scratch path. Pick a unique name. Check that no installed plugin or marketplace
uses it.

```sh
root="$scratch/desk-check"
name=desk-check
npm run dev:mod -- --desktop "$root" "$name" preview-plan
cd "$root/project"
export SUBAGENT_PLATFORM_DATA="$root/data"
mkdir -m 700 "$SUBAGENT_PLATFORM_DATA"
git init -q
claude plugin validate --strict "../store/$name"
claude plugin marketplace add --scope local "$root/store"
claude plugin install --scope local "$name@$name-store"
```

The builder creates a separate command, pane, plugin state and MCP server. Its
fixture process sets `SUBAGENT_PLATFORM_DATA` under the new directory and
answers panel calls without starting the service. Keep the checkout available.
Use [the demo console](development.md#demo) for separate service checks. Never
point the test plugin at an installed service.

Open the new folder in a local Code chat. Confirm its path before trusting it.
If the command is missing in a new chat, use the built-in `/context` command to
initialize the session. Select `/desk-check` from Commands. Look for
**desk-check**, **Plan: split billing** and a line with `preview-plan`, a
process ID and `true` in `$root/fixture.log`. Stop if they disagree. Use only
sample files and drafts. Prompt actions use the real host. Do not send a live
prompt or use **Add folder** with a test command. With a folder attached,
Desktop can send even a local slash command to the model.

Archive the test chat. From the disposable project, remove its local entries.

```sh
claude plugin uninstall --scope local "$name@$name-store"
claude plugin marketplace remove --scope local "$name-store"
```

Check that the project's `.claude/settings.local.json` no longer lists the
plugin or its marketplace, and that the logged process has exited, before
removing the disposable directory. Use a new directory and name for a rebuild.
