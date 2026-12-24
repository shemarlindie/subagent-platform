# UI verification

Use this guide to check, capture and record both panels with sample data. Start
with the [workflow](#workflow) for a check in the browser, or
[drive a panel](#drive-either-panel) from a command. Check the result against
the [design review](#design-review).

## Workflow

1. Reuse the `panel-dev` server from `.claude/launch.json` (port 5317), or start
   `npm run dev:ui`. Start `service-dev` (port 17317) only for live data. Start
   or restart a server without asking, and tell the user when you do.
2. Open `http://127.0.0.1:5317` and choose **Surface**. For Codex, set **Data**
   to **Fixtures**. Claude Code always uses fixtures.
3. Check the relevant scenarios at narrow and wide widths, and in both themes
   when layout or styling changes. Check keyboard navigation, focus, loading,
   error and empty states when the change involves them.
4. Afterwards, use **Reset projects** and clear **Claude Code unavailable**,
   **Claude sign-in ending** and **Signed out** if you changed them. Stop the
   servers you started, and leave others running.

Fixtures make no model calls and send nothing to a real chat. Use live data only
for behavior fixtures cannot show, with **Launch: Global** and without starting
tasks.

Add a fixture for each new activity row or event kind, and
[register it](development.md#recorded-fixtures).

## Drive either panel

`npm run panel:capture` defaults to Codex. Add `--surface claude-code` for
Claude Code. Find task IDs with `npm run panel:fixtures` and options with
`--help`. Use `--inspect` to list roles and names. Claude Code desktop replay
also lists control keys and selectors.

```sh
npm run panel:capture -- --task preview-plan --inspect
npm run panel:capture -- --surface claude-code --task preview-plan --inspect \
  --target plan --pad 8 --out step.png
npm run panel:capture -- --surface claude-code list \
  --click search-tasks --type config --click task-search-apply \
  --wait 'text=Results for' --click task-preview-question \
  --wait 'text=YAML' --out question.png
```

- `--task <id>` opens Chat in Codex or the task desk in Claude Code. Choose
  `--width 360`, `480` or `760`, or set `--size WIDTHxHEIGHT` in pixels. Use
  `--theme light` or `dark`.
- `--host '{"planUsage":"limited"}'` sets fixture options. Both support
  `claudeUnavailable`, `claudeSignInEnding`, `signedOut`,
  `claudeSandboxUnavailable`, `codexSandboxMissing`, `runsIn` (`windows` or
  `wsl`), `managedPolicy`, `planUsage`, `successfulBudgetUpdates`,
  `slowAsyncReads`, `taskList`, `addedProjects`, `removedProjects` and
  `projectNames`. See [host controls](#scope-and-host-controls) for values.
- Steps run in order. `--click`, `--hover` and `--wait` take a
  [Playwright selector](https://playwright.dev/docs/other-locators) that matches
  one element. Use `--wait-hidden` to wait until all matches disappear. `--type`
  types into the focused field. `--press` presses a key such as `Enter`.
- Repeat `--out file.png`, `--aria tree.yml` or `--log calls.json` at any step.
  The log shows Codex bridge entries or Claude fixture calls with arguments,
  results and errors in completion order. It omits uploads and file pages.
  `--target <selector>` crops subsequent screenshots with optional `--pad <px>`.
  Use `--target ''` to return to the whole panel.
- If a step fails, look for `*-failure.png` and `*-failure.yml` beside the first
  output, or `capture-failure.*` in the working directory.

### Compare revisions

```sh
npm run panel:capture -- --task preview-plan --base HEAD
npm run panel:capture -- --surface claude-code --task preview-plan --base HEAD
```

`--base <ref>` replays the steps on a trusted Git revision with the current
fixtures and dependencies, then saves `before`, `after` and a `diff.png` with
changed pixels in red. Differences don't fail the command. Use `--dir <folder>`
to choose where the output goes.

## Claude Code pane captures

Start with the default, 480 × 900 px in the light theme. Check 360 px for narrow
layouts and 760 px for wide ones.

```sh
npm run panel:capture -- --surface claude-code task
npm run panel:capture -- --surface claude-code worker --width 360 --theme dark
npm run panel:capture -- --surface claude-code archived --width 760
```

Install [Claude Code](../README.md#install) on your `PATH` or set
`SUBAGENT_PLATFORM_CLAUDE_PATH` to its executable. For screenshots, install
Chromium with `npx playwright install chromium`.

The Claude Code dev host and graphical captures replay a pinned Claude Desktop
build. On first use they download it from Anthropic (441 MB) and keep its
renderer archive, `ion-dist.asar`, in
`~/.cache/subagent-platform/claude-desktop/<version>/`. The download needs
`unzip`. To replay another build, such as the installed app, set
`CLAUDE_DESKTOP_ASAR` to its `ion-dist.asar`. Replay may not work with other
builds. Terminal captures and `--tree` don't need Claude Desktop.

To move to a newer build, update `BUILD` in
[`renderer.ts`](../dev/claude-code/capture/renderer.ts) with the version, the
zip URL that
`https://api.anthropic.com/api/desktop/darwin/universal/zip/latest/redirect`
redirects to, and the zip's SHA-256. Then update the names that `desktop.html`
imports and `renderer.ts` loads until captures pass.

Captures run the mod in an isolated project where a local endpoint rejects model
calls. Check native focus, scrolling and app shortcuts in the app itself.

Omit `--task` to use a prepared scene. Choose `task` (default), `list`,
`search`, `chat`, `changes`, `worker`, `finished`, `manage`, `archived` or
`settings`. Use `task` for the question form, `chat` for Conversation and
`finished` for a Codex task with the plan meter. Desk states have their own
scenes: `running`, `permission` (with folder trust), `oversized`, `limit`,
`answered` and `wrap-up`.

- `--tree` saves the CLI drawing as JSON without Chromium.
- `--platform terminal` renders the task desk in xterm.js, for the `task` scene
  or a `--task`. It needs Unix and Python 3, and rejects interaction steps. Use
  the [fixture mod](development.md#choosing-a-development-tool) to check
  keyboard focus and scrolling.
- `--platform vscode` and `--platform mobile` draw what the CLI sends to those
  apps with the desktop renderer.

Terminal and tree captures take `--size` in columns and rows, and `--dir` in
place of `--out`.

## Screenshots

Capture the panel or the changed element, never the whole dev host page. Use
both when the change is small within the panel. Screenshots people will see need
2x pixels, which the command and `withPanel` produce. The built-in browser pane
captures at 1x, so use it only for checking.

### Screenshot command

Pass a dev host link instead of a task to open a specific page. Its `surface`
parameter selects the panel.

```sh
npm run panel:capture -- "/?data=fixtures&display=fullscreen&dw_page=settings&dw_section=about" \
  --click 'role=region[name="Codex"] >> role=button[name=/CLI upgrade/]' \
  --wait 'role=region[name="Codex"] >> text="Upgrade"' \
  --target 'role=region[name="Codex"]' --pad 12 --out codex.png
```

- `--host '<json>'` sets other [host settings](#scope-and-host-controls), keyed
  as in `Settings` in `dev/panel/host/host-helpers.ts`. Settings that hold JSON
  take it as a string:
  `--host '{"managedPolicy":"{\"claude\":{\"prompts_denied\":true}}"}'`.
- The [shared steps](#drive-either-panel) run inside the iframe. For Claude
  Code, increase `--size` if the target doesn't fit.
- Console and page errors print as they happen.

### Screenshot scripts

For other flows, keep a script in your scratch folder and run it from the
checkout with `npx tsx < <script>.mts`, so it resolves the checkout's modules
and packages:

```ts
import { expect } from "@playwright/test";

import { withPanel } from "./dev/panel/capture/panel-video.ts";

await withPanel(
  "/?data=fixtures&display=fullscreen&dw_page=settings",
  async ({ panel, click, waitForAnimations, screenshot }) => {
    await click(panel.getByRole("tab", { name: "About" }));
    await expect(panel.getByRole("heading", { name: "About" })).toBeVisible();
    await waitForAnimations();
    await screenshot("about.png", {
      target: panel.locator(".settings-about-body"),
    });
  },
);
```

- Playwright's own clicks and element screenshots miss inside the zoomed panel.
  Use `click(locator)`, `hover(locator)` and `screenshot(out, { target, pad })`
  instead.
- Collapsible panels, popups and dialogs animate as they open. Wait for content
  that identifies the view, then call `waitForAnimations` before a screenshot,
  click or hover. It waits for the panel's animations that end, and skips loops
  and scroll-driven ones.

Avoid Playwright's `animations: "disabled"`. It also ends scroll-driven
animations, so scrolling lists show their edge fades as if scrolled to the
bottom. For an intermediate frame, use a [recording](#recordings).

`waitForAnimations` waits for animations, not content. The live conversation and
streaming [fixtures](#fixture-catalogue) repeat and have no final state, so
record them instead.

## Recordings

Install Playwright Chromium and FFmpeg. Record either fixture panel with a dev
host link and ordered actions. The command saves `panel.mp4` in `--dir`. Use
`--play <ms>` for a minimum playback duration.

```sh
npm run panel:record -- '/?surface=claude-code&dw_task=preview-edit-log' \
  --click '[data-press-key="tab-changes"]' --wait 'text=added.txt' --dir tabs
```

For custom captures, run a [script](#screenshot-scripts) that calls `record`.
For example, record a streamed reply from the chat timeline:

```ts
import { withPanel } from "./dev/panel/capture/panel-video.ts";

await withPanel(
  "/?data=fixtures&display=fullscreen&dw_task=preview-live-conversation&dw_tab=chat",
  async ({ panel, record }) => {
    const reply = panel.locator("[data-streaming]");
    await reply.waitFor({ timeout: 60_000 });

    await record(
      "video-captures/chat.mp4",
      () => reply.waitFor({ state: "hidden", timeout: 60_000 }),
      {
        target: panel.locator(".chat-timeline"),
        output: { width: 960, height: 960 },
      },
    );
  },
  { panelSize: { width: 640, height: 720 }, scale: 1.5 },
);
```

- `withPanel` accepts `panelSize` and `viewport` in CSS pixels, plus `scale`
  (default 2).
- `record` defaults to the whole panel. A `target` is a locator resolved at the
  start or a rectangle in `page.mouse` coordinates. An exact `output` uses even
  dimensions and supports `contain` (default), `cover` or `stretch`. Resize the
  browser between MP4 recordings.
- For custom encoding, call `capturePngFrames(page, dir, actions)` from
  `dev/panel/capture/screencast.ts`. Use a fresh directory and one capture per
  Chromium instance. Feed its `frames.ffconcat` into FFmpeg with
  `-safe 0 -f concat -i <dir>/frames.ffconcat`.

### Feature demos

Record a demo to show a new or changed feature in use.

- Follow the order a user meets the feature. Start before it appears, show live
  content arriving, then cover every action, each way to do it, and states such
  as missing content.
- Hold each new state for one to two seconds, or longer when there is text to
  read.
- Use realistic mock content with nothing private in it. Plain shapes make
  scrolling and zooming hard to follow.
- Draw a pointer that follows `page.mouse`, since recordings have none. Ease it
  between targets and shrink it on each press.
- Caption each step in one sentence below the panel, inside `record`'s `target`.
  Name the keys and gestures it uses.
- Simulate a trackpad pinch with small wheel steps while `Control` is held.
- Make demo-only fixture changes, such as revealing a task's events one at a
  time, in [another checkout](#comparison-recordings).
- Log the state after each step to catch missed clicks, then look over a contact
  sheet:
  `ffmpeg -i demo.mp4 -vf "fps=1/2,scale=400:-1,tile=8x8" -frames:v 1 sheet.png`.
- Show the user the video before adding it to the pull request, and replace it
  when the behavior changes.

### Comparison recordings

Add `--base <ref>` to replay the same actions against a trusted Git revision and
the working tree. Each side uses the current fixtures and dependencies. The
folder gets `comparison.mp4`, `comparison.png` and `report.json`.

For layout checks, freeze the fixture clock at `--start <ms>` and inspect
`comparison.png`. This example holds the reply at 22 seconds. With `--base`,
`--play 0` is the default. Interactions and UI animations still run.

```sh
npm run panel:record -- '/?surface=claude-code&dw_task=preview-live-conversation' \
  --base HEAD --start 22000 --play 0 --dir replies
```

For motion and scrolling, use `--start 20000 --play 5000` to play five seconds
from the 20-second mark. Review `comparison.mp4`. Each side polls and renders
independently, so even identical builds can show different text for over a
second.

`withComparison` records one fixture scenario on several versions of the panel
and joins them side by side into a video, stills or both. Each side shows a
header with its label, an optional note, a shared caption and live readouts. For
example, compare a variant of one file with the working tree:

```ts
import { withComparison } from "./dev/panel/capture/comparison.ts";

await withComparison({
  sides: [
    {
      label: "Before",
      note: "Native smooth scroll",
      color: "#b74331",
      source: {
        folder: "<scratch>/variants/before",
        paths: ["src/panel/features/tasks/evidence/end-follower.ts"],
      },
    },
    { label: "After", color: "#16825e" },
  ],
  path: "/?data=fixtures&display=fullscreen&dw_task=preview-live-fast-streaming&dw_tab=chat",
  clock: { startMs: 2000 },
  playMs: 7500,
  out: "video-captures/chat-scroll",
  caption: "Same reply · 1,500 characters per second",
  scenario: async ({ panel, play }) => {
    await panel.locator('[data-streaming="true"]').waitFor();
    await play();
  },
});
```

A side's `source` sets the code it shows. Without one, it shows the working
tree. Pick the one that isolates the change best, and say in the PR which you
used:

| Source                                  | Shows                                                                    | Use for                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `{ ref }`                               | A Git revision with the current fixtures                                 | Most changes, and every Claude Code comparison                                                      |
| `{ ref, paths }` or `{ folder, paths }` | Today's Codex panel with those files swapped                             | A few files whose imports still match. It isn't a true old version, so don't present it as one.     |
| `{ checkout }`                          | A whole tree, such as `git worktree add --detach <scratch>/before <ref>` | Changes to fixtures too. Link `node_modules` from this checkout and remove the worktree afterwards. |
| `{ origin }`                            | Any running dev host                                                     | Anything else. Its fixtures keep their own clock, so the sides can drift apart.                     |

For a style-only change, the scenario can append a style tag on one side before
`play`.

- `scenario` runs once per side. It waits for readiness, then calls `play` with
  any actions to record, `still(name)` to save an image, or both. Every side
  must do the same.
- `clock` holds the live fixtures at `startMs` until `play`, then runs them at
  `speed` (default 1) for `playMs` (default 0, for interactions only). Start
  just before the event under test, and slow the clock to stretch streaming.
  `animationSpeed` separately slows CSS animations and transitions, such as 0.25
  to show a collapse at a quarter speed.
- `readouts` show a live number or text under each side. Their functions run in
  the page, so they can't use the script's variables.
- `out` gets the video, stills and `report.json`, even when a run fails.

The options in [`comparison.ts`](../dev/panel/capture/comparison.ts) describe
the rest.

Record in your own worktree, since another session can switch a shared
checkout's branch, and avoid other heavy CPU or GPU work while recording. Before
sharing a video, extract a frame from the middle with
`ffmpeg -ss <seconds> -i comparison.mp4 -frames:v 1 frame.png` and check that
each side shows the expected behavior.

## Design review

Check each affected surface at narrow and wide widths and in both themes.

- The next step is obvious, and each state the workflow checks has a designed
  view, per
  [Loading and pending UI](panel-architecture.md#loading-and-pending-ui).
- Content doesn't jump as states change, per
  [Layout stability](panel-architecture.md#layout-stability). Fast shifts are
  easy to miss, so check with **Slow async reads** or a recording with delayed
  reads.
- Hierarchy, spacing, alignment and typography match nearby UI.
- Controls follow the
  [shared conventions](panel-architecture.md#shared-controls), icon-only
  controls have accessible names, and focus order and touch targets work.
- Text meets WCAG AA contrast (4.5:1 for body text, 3:1 for large text and UI
  components) in each host theme.

Compare before and after screenshots for visible changes. Where these docs are
silent, recommend a fix and leave the rules as they are.

## Scope and host controls

Both panels share **Launch**, **Theme**, **Width**, fixture options and the
inspector. Changing theme or width keeps the current session. Changing launch
scope or fixture options starts a new one. The host saves settings in browser
storage. Override saved choices in a link with `surface` (`codex` or
`claude-code`), `launch` (`thread` or `global`), `theme` (`light` or `dark`) and
`width` (`360`, `480`, `760` or `fill`).

Choose **Launch > Task** to pick a fixture on either surface. Links can open a
task tab (`chat`, `changes` or `details`, plus `activity` in Codex) or a
settings section.

- Codex opens by default. Try
  `/?display=fullscreen&launch=global&dw_task=preview-plan&dw_tab=chat`.
- For Claude Code, try
  `/?surface=claude-code&dw_task=preview-edit-log&dw_tab=changes` or
  `/?surface=claude-code&dw_page=settings&dw_section=about`. The Bridge log
  skips successful update polls. Switching surfaces or closing the tab ends the
  CLI session.

Codex also accepts `data` (`fixtures` or `live`), `display` (`inline` or
`fullscreen`) and the panel's other `dw_*` parameters. The following table
includes Codex host capabilities.

| Control                               | Use                                                                                                                                                                                                                                                                                 |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Launch**                            | **Thread** shows one conversation's tasks. **Global** shows every project and conversation. `dev-thread` has `/demo/project` and `/demo/website` tasks, `other-thread` owns two, and `projects-thread` fills `/demo/mobile` and `/demo/docs` to show long and short project groups. |
| **Theme**, **Display**, **Width**     | A short 360px frame can scroll the whole inspector, so use a taller or wider frame to check the fixed-header layout.                                                                                                                                                                |
| **Send messages**, **Update context** | Vary the host capabilities the panel sees.                                                                                                                                                                                                                                          |
| **File downloads**                    | Off, **Export file** saves to the home folder of the computer running the service.                                                                                                                                                                                                  |
| **Successful limit updates**          | Lets budget Apply, Continue prefill and the send-button tooltip succeed without a service.                                                                                                                                                                                          |
| **Slow async reads**                  | Delays fixture content reads, including the initial task list, so you can inspect loading placeholders. Writes and live mode are unaffected.                                                                                                                                        |
| **Inspector > Bridge log**            | Lists tool calls, message and context requests, file downloads and display-mode changes, including those made while the inspector was closed. `served` names the source that answered each call.                                                                                    |
| **Inspector > Host settings**         | Holds the controls below.                                                                                                                                                                                                                                                           |

In **Global** with **All**, search for `preview-mobile` to see linked, detached
and missing checkouts. Add `parent=1` to try an unlisted path under `/projects`
in **Advanced task**.

In `projects-thread`, `/demo/docs` holds 60 read completed tasks, which **Done**
and **All** load a page at a time.

`tasks=long` adds 12 missing folders and 3,000 failed tasks in `/demo/history`.
Those tasks can't be pinned or archived. Use `tasks=standard` to reset.

Host settings:

- **Sandbox cwd** supplies the chat directory. The default is the checkout,
  which is not a fixture project and shows **Allow tasks here**. Enter
  `/demo/website` to open that project.
- **Plan usage** previews usage levels, stale readings, unavailable quota and no
  plan.
- **Managed policy (JSON)** takes discovery policies keyed by `claude` or
  `codex`. **Insert example** shows both providers. Leave it blank for neither.
- **Added projects** lists projects you registered. They persist across reloads
  until **Reset projects**.
- **Host style variable overrides** takes JSON. See [Host styles](#host-styles).

## Fixture catalogue

`npm run panel:fixtures` lists each fixture's id, title and what it shows. Open
one with `dw_task=<id>`.

Read marks and queued messages reset when the preview reloads. To check adding a
folder without Git, use a path with `no-git` in it in **Manage projects…**.

Changes fixtures in `dev/panel/scenarios/change-fixtures.ts` replay recorded
edits into real temporary Git repositories for file previews and worktree
actions. Worktree actions change these repositories. A Vite restart or a service
source edit rebuilds them. To get fresh state without restarting a shared dev
host, start another with `npx vite --port <port> --strictPort`.

## Measurement

The panel runs in an iframe. Inspect its `contentDocument` when the browser tool
supports DOM inspection.

- If the tool's form input does not change a host select, set `.value` and
  dispatch `change`.
- Use `getBoundingClientRect` for layout and `scrollIntoView` for long feeds.
- Hidden panes throttle frames. To inspect an exact animation state, pause
  `element.getAnimations()` and set `currentTime`.

## Host styles

The dev host sends no style variables by default. Enter JSON in **Host style
variable overrides** to test them. `dev/panel/host/host-styles-light.json` and
`host-styles-dark.json` hold captures from Codex desktop's MCP App context for
reference. The panel drops style keys the installed SDK does not recognize, so
new host keys do not break initialization.

## Checks in Codex

The dev host does not reproduce Codex's iframe sandbox, CSP or placement.
Automated tests and fixture screenshots cannot show message delivery or
placement in Codex. For changes that affect the panel in Codex, build and open
an approved repository in Codex, then check:

| Change           | Check                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Any panel change | Scope and New task prefills, without submitting. Then reopen an existing task.                                                              |
| Entrypoints      | The sidebar entrypoint and switching between inline and expanded.                                                                           |
| Folder browsing  | On macOS, **Browse** and cancel leaves the selection unchanged. Choosing a valid Git root registers and selects it without starting a task. |
| Scope            | Two chats with different projects stay separate.                                                                                            |
