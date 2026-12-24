# Local development

Use this guide to build, run, change and check the project from a checkout. See
[UI verification](ui-verification.md) for checking the panels in a browser.

Run every command from the project root. You need Node.js 24 or later and Git.

## Setup

```sh
npm ci
cp -n .env.example .env
```

`npm ci` downloads the
[Claude Code mod types](claude-code-mod.md#claude-code-api). Run
`npm run prepare` if you skipped install scripts or switched to a branch that
uses a different version of the types.

`npm run dev`, `dev:ui`, `dev:reset`, `start` and `projects` load `.env` when
present, and shell variables take precedence. The example keeps data in
`.subagent-platform/live`. See the
[configuration table](configuration.md#environment-variables) for every
variable.

If the plugin is installed too, give the checkout its own `PORT`, such as
`17318`, in `.env` and in any MCP environment.

## Choosing a development tool

| Command           | Use for                                                     | Worker                                                 |
| ----------------- | ----------------------------------------------------------- | ------------------------------------------------------ |
| `npm run dev:ui`  | UI development, prepared scenarios and host/layout controls | Prepared fixtures, or a connected backend in live mode |
| `npm run dev:mod` | The Claude Code mod in a terminal                           | Prepared fixtures                                      |
| `npm run demo`    | Interactive service testing with disposable data            | Fixture worker with no model calls                     |
| `npm run dev`     | Backend development                                         | Claude and Codex model calls can incur costs           |

Use `npm run panel:capture` to
[drive either panel](ui-verification.md#drive-either-panel) with fixtures. For
terminal checks, run `npm run dev:mod`, then the `claude --plugin-dir` command
it prints, and enter `/delegated-work`. For native checks, follow the
[isolated Claude Desktop setup](claude-code-mod.md#check-in-claude-desktop).

## Run the service

| Use           | Command                        | Apply backend changes            |
| ------------- | ------------------------------ | -------------------------------- |
| Development   | `npm run build && npm run dev` | Restarts when sources change.    |
| Built service | `npm run build && npm start`   | Rebuild and restart the service. |

Both serve the panel from `dist/app.html` at `http://127.0.0.1:17317`.
`npm run dev` doesn't rebuild the panel, so follow
[What reloads when](#what-reloads-when) after edits. Ctrl-C stops the service
and interrupts active turns.

Only one service can own a data directory. If one is running, an interactive
start on macOS or Linux shows it and asks before stopping it.

Check the service from another terminal:

```sh
curl --fail http://127.0.0.1:17317/health
npm run projects -- list
```

The standalone console shows the panel in a browser for debugging. Open
`http://127.0.0.1:17317`, since the service can reject `localhost`, and sign in
with the contents of `<data-directory>/admin-token`.

### Reset service data

`npm run dev:reset` asks for confirmation, clears the configured data directory
and restarts the service if it was running. On Windows, stop the service first.

## Panel dev host

```sh
npm run dev:ui
```

Open `http://127.0.0.1:5317` and choose a **Surface**. Both panels share fixture
settings, launch scope, theme, width and the inspector.
[UI verification](ui-verification.md#scope-and-host-controls) covers controls
and direct links.

- **Codex** supports React Fast Refresh, CSS hot replacement and live data.
- **Claude Code** uses the
  [desktop renderer](ui-verification.md#claude-code-pane-captures) and an
  isolated fixture session on localhost. Choose **Relaunch** to rebuild the mod
  after edits.

### Codex data sources

**Data: fixtures** needs no service. Interactions update simulated state, and
prepared fixtures can't start tasks. Changes and worktree calls listed in
`FIXTURE_SERVICE_TOOLS` run real service code against disposable repositories,
which reset when you edit the source. Fixtures live in `dev/panel/scenarios/`
and stay out of the production bundle.

**Data: live** connects to a running service through the Vite proxy, which adds
the admin token so it never reaches the page.

- The proxy finds the service from `SUBAGENT_PLATFORM_URL`, then
  `SUBAGENT_PLATFORM_ORIGIN`, then the data directory's `service.json`, then
  port 17317. `PORT` sets the dev host's own port.
- Start the service first, and restart Vite after its port changes.

For a fixture worker, follow [Demo](#demo). For real workers with throwaway
data, give both processes the same data directory:

```sh
SUBAGENT_PLATFORM_DATA=/tmp/panel-dev PORT=4399 npm run dev
SUBAGENT_PLATFORM_DATA=/tmp/panel-dev npm run dev:ui
```

### Access from your local network

Pass `--host` to listen on network interfaces:

```sh
npm run dev -- --host
npm run dev:ui -- --host
```

Then open `http://<service-computer-LAN-IP>:5317` for the dev host or
`http://<service-computer-LAN-IP>:17317` for the console. The dev host's live
mode needs `--host` only on `dev:ui`. Restart after your network addresses
change.

The dev host adds the admin token, so anyone who can reach it can control the
service in live mode. Use these flags only on a trusted local network. Public
and multi-user hosting are out of scope.

## Recorded fixtures

The dev host has two kinds of task fixtures:

- Synthetic fixtures built with `dev/panel/scenarios/timeline.ts`.
- Recorded tasks in `dev/panel/recorded/`. Codex fixtures keep normalized
  events. Claude fixtures also keep the original SDK messages.

`dev/panel/scenarios/fixtures.ts` registers both. Add a line to
`fixture-notes.ts` beside it when a title doesn't say what the fixture shows.

For Claude, start the service with `SUBAGENT_PLATFORM_FULL_EVENTS=1` before
running the task. Codex can record with the default event settings. Export the
task from its service database:

```bash
npm run fixture:record -- --db <data-directory>/service.sqlite --task <task id> --name <name> --title "Recorded: <what it shows>" --start 2026-10-02T11:40:00.000Z --first-id 3400
```

This writes `dev/panel/recorded/<name>.json` for task `preview-recorded-<name>`
in the `dev-thread` thread and `/demo/project` project. Import the file in
`fixtures.ts` and add it to `recordedFixtures`.

- Choose a `--first-id` past the event IDs other fixtures use.
- Choose a `--start` that places the task where you want it in the newest-first
  list.

The recorder replaces machine paths, identifiers and thinking signatures,
removes local Claude configuration and private usage details, and shifts event
IDs and times. Claude events are derived again from the sanitized SDK responses.

Review the output before committing, because prompts and file contents can still
hold private information. The recorder rejects common machine identifiers, but
that check cannot prove the recording is safe to share. Use
`--replace '<from>=<to>'` for anything else, as often as you need.

## Connect Codex from a checkout

To run a checkout in Codex without installing it, build it, pick one transport
and add its example to `~/.codex/config.toml`. To install a local build as a
plugin in either app, see [Install a local build](#install-a-local-build).

- Remove the plugin first, or Codex runs both servers.
- Replace the existing server entry when switching transports.
- To return to the plugin, delete `[mcp_servers.subx]` and its tables, and stop
  the checkout's service.

### Stdio

Run `npm run build`, then point Codex at the built stdio proxy. The proxy
ignores the checkout's `.env`, so give it the service's data directory as an
absolute path. With the example `.env`:

```toml
[mcp_servers.subx]
command = "node"
args = ["<checkout-root>/dist/stdio.js"]

[mcp_servers.subx.env]
SUBAGENT_PLATFORM_DATA = "<checkout-root>/.subagent-platform/live"
```

The proxy starts the service when needed.

### Streamable HTTP

Codex doesn't start the service over HTTP, so keep `npm start` or `npm run dev`
running. Then configure the endpoint:

```toml
[mcp_servers.subx]
url = "http://127.0.0.1:17317/mcp"

[mcp_servers.subx.http_headers]
Authorization = "Bearer <admin-token>"
```

Replace `<admin-token>` with `SUBAGENT_PLATFORM_TOKEN` if you set it, or the
contents of `<data-directory>/admin-token`. Keep the file private. An HTTP
client sends the token without checking that the
[real service](configuration.md#admin-token) holds the port, so prefer stdio on
a computer you share.

### Verify either connection

Reload the MCP connection in Codex and open **Delegated Work** from a chat. It
shows the same tasks as the dev host in live mode. See
[Checks in Codex](ui-verification.md#checks-in-codex) for what to look at.

## Demo

Reuse this checkout's demo if it's running. Otherwise run `npm run demo`. If
another program holds port 17317, choose a free port, for example
`PORT=17318 npm run demo`, and use it in place of 17317 below.

The demo builds the project, registers `.subagent-platform/demo-repository` and
starts the service with disposable data in `.subagent-platform/demo`. Only the
fixture worker runs, so there are no model calls.

For the standalone console, sign in at `http://127.0.0.1:17317` with
`local-demo-only-not-a-real-token`.

For UI hot reload, connect the dev host to the demo:

1. Start Vite in another terminal with the demo connection:

   ```sh
   SUBAGENT_PLATFORM_DATA="$PWD/.subagent-platform/demo" \
   SUBAGENT_PLATFORM_TOKEN=local-demo-only-not-a-real-token \
   SUBAGENT_PLATFORM_URL=http://127.0.0.1:17317 npm run dev:ui
   ```

2. Open `http://127.0.0.1:5317`, choose **Codex**, **Data: live** and **Launch:
   global**, then **Relaunch**.
3. Select the demo repository in New task.

[Fixture scenarios](fixture-scenarios.md) lists the prompts that trigger each
worker behavior.

### Drive the demo from scripts

A browser script signs in the way the browser flows do, by posting the demo
token to `/api/login` with the service's `Origin`:

```js
await page.request.post("http://127.0.0.1:17317/api/login", {
  data: { token: "local-demo-only-not-a-real-token" },
  headers: { Origin: "http://127.0.0.1:17317" },
});
```

To call a tool with agent authority, post its arguments with the token as a
bearer credential and the `X-Subagent-Platform` header. Console sessions and
`/api/user-tools/` calls carry
[user authority](mcp-reference.md#app-and-user-authority). A service that runs
in [WSL2](wsl.md) for Windows apps also needs an `X-Windows-Data` header with
the URL-encoded `windowsData` from its `service.json`.

```sh
curl -s http://127.0.0.1:17317/api/tools/get_settings \
  -H "Authorization: Bearer local-demo-only-not-a-real-token" \
  -H "X-Subagent-Platform: 1" -H "Content-Type: application/json" \
  -d '{}'
```

## What reloads when

| Change                               | To see it                                                               |
| ------------------------------------ | ----------------------------------------------------------------------- |
| `src/panel/` in the Codex dev host   | Nothing. Fast Refresh applies it                                        |
| `src/panel/` in Codex or the console | `npm run build`, then reopen the panel or reload the page               |
| Claude Code pane in the dev host     | Choose **Relaunch**                                                     |
| Claude Code terminal fixture         | Run `npm run dev:mod`, then restart the session                         |
| Service code                         | `npm run dev` restarts automatically. Restart `npm start` after a build |
| Shared modules                       | Refresh the panel as above. `npm run dev` restarts automatically        |
| Tool metadata or panel resource URI  | Restart the service, then reload the MCP connection in Codex            |
| `.env` or `vite.config.ts`           | Restart the affected processes                                          |

## Generated validation schemas

Pick the validation source by what the contract owns:

| Contract                                                                                                                                        | Source                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plain boundary data, such as settings documents, panel output and event payloads                                                                | TypeScript types with generated Zod schemas. Edit the source types and regenerate.                                                                       |
| Inputs with transformations, defaults or substantial validation, such as task start, tool inputs, settings updates, stored tasks and SDK inputs | Handwritten Zod with inferred TypeScript types.                                                                                                          |
| Database rows                                                                                                                                   | Validators derived from Drizzle tables at deserialization. Serialized JSON needs its own payload validation. See [Database and migrations](database.md). |
| Internal data that needs no runtime validation                                                                                                  | Plain TypeScript.                                                                                                                                        |

The generator finds every `src/**/*-contract.ts`. JSDoc supplies rules that
types can't express, such as `@strict` to reject extra properties, `@format url`
and `@default`.

To add a contract:

1. Put exported types in a feature-owned file such as
   `src/core/service/features/<feature>/message-contract.ts`:

   ```ts
   /** @strict */
   export interface Message {
     body: string;
   }
   ```

2. Run `npm run schemas:generate`. This creates the adjacent
   `message-contract.generated.ts`, which exports `messageSchema`.
3. Call `messageSchema.parse(input)` at the boundary and use the source type
   internally.
4. Test accepted and rejected data beside the contract.

Commit the source, generated file and tests together.

A contract can import types only from other contracts. A type from anywhere else
would generate a permissive `z.any()`, so the generator rejects it. Write those
schemas by hand, as in `src/providers/claude/shared/task-options.ts`.

## Build

`npm run build` regenerates schemas, cleans `dist/`, type checks the service and
builds the service, browser panel (`dist/app.html`) and Claude Code mod
(`dist/mod.js`). The builds enforce runtime boundaries and exclude tests and
development tools.

`npm run release:assemble` builds a local marketplace in `release/<host>` for
each plugin in `plugins/<host>`. Each package bundles the service, browser
panel, migrations, assets, delegation skill, README and license, so it runs
without `node_modules`. Only the Claude Code package includes the mod. Neither
includes a worker CLI or `docs/`.

The package name, description and keywords come from
`plugins/<host>/package.json`, the plugin ID from the host's plugin manifest,
and the version from the root `package.json`. The marketplace name
`shemarlindie` is part of the plugin ID and its data path, so it must not
change.

To test a build, add `./release/<host>` as the marketplace. Adding the checkout
itself installs the published version its marketplace lists.

Two suites in `npm test` check the packages:

- `packed-artifact.test.ts` runs an extracted Codex package outside the
  checkout. It fails if the package's top-level file list changes.
- `marketplace-install.test.ts` installs both packages with each app's CLI into
  a temporary home. It uses `CODEX_BIN` and `SUBAGENT_PLATFORM_CLAUDE_PATH`, or
  the CLIs on `PATH`. Outside CI, a missing CLI skips its test.

To run one alone after a build:

```sh
npx vitest run tests/integration/package/marketplace-install.test.ts
```

Set `MARKETPLACE_SOURCE` to a published marketplace, such as
`owner/repo@v1.2.3`, to install from it. Its version must match the checkout's.

### Install a local build

```sh
npm run dev:plugin -- install
npm run dev:plugin -- update
npm run dev:plugin -- uninstall
```

These target Codex. Append `--host claude-code` for Claude Code. Both plugins
share a service and data, so install the same build in both apps. Restart the
app to load it.

Install and update replace the plugin and its `shemarlindie` marketplace with
the local build. Uninstall keeps task data.

- The script asks whether to stop the running plugin service, or use
  `--stop-service`. Running turns get up to 10 minutes to finish. Stop it when
  you change backend code without changing the version.
- On Windows, quit Codex in the system tray and close any terminals running it
  before you change the Codex plugin.
- The script reads `SUBAGENT_PLATFORM_DATA`, `CODEX_BIN`,
  `SUBAGENT_PLATFORM_CLAUDE_PATH` and `CODEX_HOME` from the shell and ignores
  `.env`.

## Checks

```sh
npx playwright install chromium
npm test
```

Install Chromium once after setup, and again when a Playwright upgrade needs it.
Windows command fixtures use the C# compiler included with .NET Framework 4.x.

- `npm test` runs every check, the build, Playwright and Vitest. Run the
  [Claude Code pane checks](claude-code-mod.md#build-and-verification)
  separately with `npm run test:mod`.
- `npm run check` runs the checks and build without tests.

Before pushing, run the [code audit](../scripts/audit/README.md).

To isolate a failure, run `npm run schemas:check`, `npm run format:check`,
`npm run lint`, `npm run knip`, `npm run typecheck` or `npm run build` on its
own.

For focused checks during iteration:

| Command                      | Runs                                                         |
| ---------------------------- | ------------------------------------------------------------ |
| `npm run test:e2e`           | Browser flows, after a build                                 |
| `npm run test:unit`          | Vitest `unit` and `unit-dom` projects                        |
| `npm run test:integration`   | Vitest `integration` project                                 |
| `npx vitest run <test-file>` | One test file                                                |
| `npm run test:watch`         | Vitest in watch mode                                         |
| `npm run report:renders`     | [Render report](react-panel.md#render-report), informational |

The Vitest commands skip the `npm test` preflight. Regenerate schemas after
contract edits, and build first when a test reads `dist/`. Vitest hides console
output from passing tests when it detects an agent. Add `--silent=false` to see
the warnings and logs CI shows.

Format edited files with:

```sh
npx prettier --write <files> && npx oxlint --fix <files> && npx prettier --write <files>
```

Prettier runs twice because its wrapping can trigger lint fixes that it then
formats.

Oxlint also enforces the [import rules](architecture.md#import-rules) and limits
file length and complexity. Lower or remove exceptions when refactoring, and
explain any increase. Remove stale complexity suppressions with
`npx oxlint --type-aware --prune-suppressions`. If Knip reports a file loaded by
path as unused, declare its entry point in `knip.json`.

[Worker verification](worker-verification.md) covers opt-in checks that make
model calls. Before changing performance behavior, compare timings with
[Measure performance](logging.md#measure-performance).

### Probe sessions

Save a session only if the probe needs to resume or inspect it, and delete it
afterwards, even if the probe fails. Outside the provider, use the workers'
identity settings for
[Claude](../src/providers/claude/service/configuration/execution-environment.ts)
or [Codex](../src/providers/codex/service/configuration/client-identity.ts).

### Choosing test coverage

Weigh a regression’s likelihood, impact and visibility against the cost of
maintaining a test. You can skip a test even if it would be the only one to
catch the failure.

When coverage is worthwhile, inspect existing tests and make the smallest
effective change in the owning suite. Give each behavior one primary test layer,
choosing the broadest that can reliably exercise it. Share setup, cleanup and
mocks where useful. Keep actions and assertions clear.

| Layer             | Location                                                                       | Covers                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Browser flows     | `tests/e2e/*.spec.ts`                                                          | User flows through the built console against real HTTP, SSE, SQLite and temporary Git repositories, with the fixture worker |
| Integration tests | `*.integration.test.ts` beside the owning code, or `tests/integration/`        | Service, transport, process and Git boundaries that need direct control or the console cannot reach                         |
| Unit tests        | `*.test.ts` or `*.test.tsx` beside the module, and jsdom suites in `tests/ui/` | Complicated logic and cases broader tests cannot reliably exercise                                                          |

Classify a test by its fixtures and assertions. Real socket and child-process
tests are integration tests even with fake services or executables.
Cross-runtime, HTTP, MCP, package and process suites go in `tests/integration/`.

Add unit tests only for parser boundaries, permission rules, async races, stale
responses, Unicode handling, state reconciliation and similar rules that the
change can break. Use jsdom tests for deterministic failures, concurrent edits,
keyboard behavior and host bridge interactions that console browser tests cannot
reproduce.

Verify overlap before removing coverage. If unsure, introduce the suspected
fault in a scratch checkout and see which tests catch it. Trim redundant cases
and assertions, including happy-path unit and mocked UI tests covered by a
browser or integration test. Name retained tests for the behavior they protect.

Check facts that are settled once a change lands while writing the change, and
leave those checks out of the suite. These include a committed migration's data
changes and query plans. Keep such a test only when a plausible later change
would silently produce wrong results, which a lost index does not.
[Change a schema](database.md#change-a-schema) describes how to check a
migration.

Test behavior and documented contracts:

- Skip assertions that only copy constant tables, property projections, CSS
  declarations, SVG artwork or placeholder markup.
- Skip code too simple to fail in a meaningful way, such as getters, wrappers
  and prop forwarding. Test it through its callers.
- Check display text that is obviously wrong when broken in the browser. Test it
  only when it has many branches.
- Derive expected results independently of the production helper.
- Keep parameterized cases, including viewport and theme loops, only when they
  protect distinct rules or boundaries.
- Leave framework and standard-library behavior to their own tests.
- Use the smallest fixtures that cross the relevant boundary, unless the test
  checks scale itself.

Test tooling under `dev/` only for fixture coverage contracts, such as SDK and
event coverage, and for the scrubbing that keeps private data out of committed
fixtures. Product tests that run the fixture worker cover the rest.

#### Test levels

Apply the [shared level rules](../AGENTS.md#test-and-documentation-levels) at
every level.

| Level | Scope                                                                                                            |
| ----- | ---------------------------------------------------------------------------------------------------------------- |
| 1     | Add no new tests or cases. Report material coverage gaps.                                                        |
| 2     | Cover the main changed or fixed behavior with the smallest useful test. Extend existing coverage where suitable. |
| 3     | Also cover concrete failure cases of the changed behavior.                                                       |
| 4     | Also cover distinct risks in directly affected behavior and boundaries.                                          |
| 5     | Broad coverage for complex or high-impact behavior, including recovery and compatibility where relevant.         |

#### Writing tests

Process tests should launch built `dist/` service entrypoints unless the source
loader is itself under test. Keep real process, socket and Git boundaries when
optimizing these tests.

Wait for readiness signals or explicit checkpoints instead of fixed sleeps. Use
worker checkpoints for queue and steer assertions, reserving elapsed-time waits
for timing behavior. Held checkpoints must remain interruptible during cleanup.
Paste incidental fixture text, and keep actual typing for keyboard behavior.
Mount the owning page for local form checks, and keep the full shell for
navigation, focus restoration and scope changes.

Unit tests, including the jsdom suites in `tests/ui/`, time out after 15
seconds. Integration and browser tests allow 60 seconds for process and worktree
setup. The `unit-dom` project uses VM forks, where objects from native APIs can
cross VM realms, so keep process, SQLite and native-boundary tests in the Node
projects. Put shared colocated test setup in a `<module>-test-harness.ts` file,
which lint, type checks and builds treat as test code.

Compare DOM nodes with Vitest's `expect`, never Node's assertion equality
methods. Formatting a failed Node assertion can hang on jsdom's document graph.
Use `toBe` for identity, `toEqual` for structure and `toBeNull` for absence.

### Browser flows

`npm run test:e2e` builds, then runs the browser flows. See
[Browser flows](../tests/e2e/README.md) for running them, reading traces and
setting up state.

## Troubleshooting

| Symptom                                       | Cause and fix                                                                          |
| --------------------------------------------- | -------------------------------------------------------------------------------------- |
| Dev host live mode logs 502                   | The service is not running, or not on the port Vite resolved at startup                |
| Dev host live mode logs 401                   | Vite and the service use different data directories, so the token does not match       |
| Codex shows different tasks than the dev host | Codex's `SUBAGENT_PLATFORM_DATA` differs from `.env`                                   |
| Service exits on start                        | Another service owns the data directory, or the port is taken, for example by the demo |
| Missing or stale generated schema             | Run `npm run schemas:generate`, then `npm run schemas:check`                           |
| No schema contracts found under `src`         | Run the command from the project root, and check that source files use `*-contract.ts` |
| Permissive validator rejected                 | Import the type from a discovered `*-contract.ts` file, or write the schema by hand    |
