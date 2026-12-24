---
name: verify-features
description: Verify, QA or own a feature or user experience of the Delegated Work panel or the service end to end, using fixtures and the fake worker so no model calls run. Use for manual-testing passes, checking a change in the browser, or confirming a feature still works before a release.
---

# Verify features with fixtures

Use this skill to check a feature the way a user meets it, then decide what
coverage it needs. Read [UI verification](../../../docs/ui-verification.md)
and [Fixture provider scenarios](../../../docs/fixture-scenarios.md) first.

Never start live tasks. Live data is for read-only checks that fixtures
can't show, with **Launch: Global** and no task starts.

## 1. Pick the scope

Name the feature area and the behaviors to check. Give each behavior an ID,
such as `CH1` for the first Changes check.
[Delegated Work panel](../../../docs/panel-guide.md) describes the expected
behavior. Then find what already exists for the area:

- Browser flows live in `tests/e2e/`, with specs named for their feature area.
  `npx playwright test --list` shows each flow's behavior. Check them by
  running the affected specs with `npm run build && npx playwright test <spec>`.
- `npm run panel:fixtures` lists the dev host tasks that show prepared states.
- [Prompt markers](../../../docs/fixture-scenarios.md#prompt-markers) and the
  scenario tables after them show how to make the demo's fake worker produce
  each state.

These areas need setup the tables don't describe:

- **Settings changes.** Prepared fixtures can't save, export or import
  settings, so use the demo. To check custom instructions on a task, save
  them, start a task with that profile and open Details.
- **New task toasts.** In the demo, open a task, then start another from a
  second console tab or with an agent `start_task` call.
- **User-only settings.** An agent `update_settings` call that sets
  `approvals`, `projects`, `profiles` or `providers.<id>` must fail and name
  the setting. `src/core/service/features/settings/settings.integration.test.ts`
  covers this.
- **[Port recovery](../../../docs/configuration.md#service-address).**
  `tests/integration/service/launcher.test.ts` covers it. To check it by hand,
  hold port 17317 with another program, then start the plugin's proxy without
  an address override.

## 2. Choose the tool

Start with [fixture captures](../../../docs/ui-verification.md#drive-either-panel).
Use the [dev host](../../../docs/development.md#panel-dev-host) for interactive
checks and the [demo](../../../docs/development.md#demo) when task controls or
settings need a service. Verify native behavior separately.

Follow the [browser workflow](../../../docs/ui-verification.md#workflow) for
server reuse and cleanup.

## 3. Drive it in a browser

Follow [Screenshot scripts](../../../docs/ui-verification.md#screenshot-scripts)
to run Playwright from the checkout. Keep scripts and captures in your scratch
folder. Pass checkout dependencies such as `chromium` to scratch modules that
can't resolve them.

### Dev host

Take screenshots with the
[capture command or `withPanel`](../../../docs/ui-verification.md#screenshots).
The command's `--aria` output lists the panel's roles and names, so read it
before writing selectors. In other scripts, use
`page.frameLocator(".frame iframe")` for panel elements. The host toolbar's
selects sit inside labels you can target with `getByLabel`, without
`exact: true`. See [host controls](../../../docs/ui-verification.md#scope-and-host-controls)
for direct links and available settings.

Use **Launch: Global** with **All** to list every fixture task and **Display:
fullscreen** to open Settings and the task inspector. Filter names
include a count, so match **All** with `getByRole("radio", { name: /^All,/ })`.
Also check the compact inline summary when the change affects it, since Codex
shows it first.

### Demo console

[Drive the demo from scripts](../../../docs/development.md#drive-the-demo-from-scripts)
shows how to sign in and call tools as an agent. Reuse `startTask`, `send` and
`openAdvancedTask` from `tests/e2e/console-actions.ts`. Open Chat before `send`.

### Checking results

- Names match partially by default, so "Reviewer" also matches "Security
  reviewer". Pass `exact: true` for fixed names, and an anchored pattern for
  names with changing text. The Changes tab reads "Changes 8", and a task
  row's name adds its profile and elapsed time, so match them with
  `/^Changes/` and `/^<title>/`.
- Wait with `expect` from `@playwright/test`, such as
  `await expect(locator).toBeVisible()`, which retries until the condition
  holds. Fixed timeouts can report a state before it settles.
- Check host calls, such as a sent message or an opened file, with the
  capture command's `--log` step.
- Reload the page to confirm a change persisted. Wait for the mutation to
  finish first.
- Check each behavior at the widths, themes and states the
  [workflow](../../../docs/ui-verification.md#workflow) lists. Save
  screenshots beside the script and look at them. Text checks alone miss
  layout faults.

## 4. Record results

Report a checklist:

```text
| ID  | Behavior                                  | Result | Evidence                     |
| CH1 | File tree opens a folded file's diff      | Pass   | verify-changes/ch1.png       |
| CH2 | Tree rows truncate at 360px               | Fail   | Name overflows its row       |
```

List what you couldn't check and why, including any
[live-only checks](#live-only-checks) the feature touches.

For before-and-after evidence, record a
[comparison](../../../docs/ui-verification.md#comparison-recordings) video or
stills. To show a new or changed feature, record a
[demo](../../../docs/ui-verification.md#feature-demos).

## 5. Decide on coverage

Follow [Choosing test coverage](../../../docs/development.md#choosing-test-coverage).
When a gap needs new coverage:

- Add a missing fixture as a scenario in `dev/panel/scenarios/`, registered
  in `fixtures.ts`, or as a marker in `dev/service/fixture-scenarios.ts`.
  Describe a new scenario in
  `fixture-notes.ts` beside it, and a new marker in the fixture guide.

## 6. Clean up

Stop the servers you started and reset the host settings you changed, as the
[workflow](../../../docs/ui-verification.md#workflow) describes.

## Live-only checks

Fixtures can't show these. They need the
[live worker checks](../../../docs/worker-verification.md),
[checks in Codex](../../../docs/ui-verification.md#checks-in-codex) or
[checks in Claude Desktop](../../../docs/claude-code-mod.md#check-in-claude-desktop):

- Native Claude and Codex permission and sandbox enforcement. The fixture simulates the
  decisions only.
- Whether turning off **Use Claude Code settings** or **Use MCP servers**
  keeps user settings, hooks and outside MCP servers out of a session beyond
  the project fixture. The live `isolated` and `parity` scenarios check the
  fixture's sources only.
- Custom instructions reaching Claude's system prompt and Claude following
  them. Tests check only the options the service passes.
- Focus, scrolling, prompts and session changes in the Claude Code pane.
- Codex placement, the iframe sandbox and CSP, switching between inline and
  expanded, and message delivery to the parent chat.
- A Codex thread with no project or working directory.
- A Codex thread that delegates several Claude requests while it works, with
  the inline preview showing each live status.
- SDK changes in a new Claude Code release. Record a fresh fixture with
  `npm run fixture:record` and replay it through
  `dev/panel/scenarios/preview-sdk-fixtures.test.ts`.
