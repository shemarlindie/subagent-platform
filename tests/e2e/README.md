# Browser flows

These Playwright flows drive the built console against a disposable service. See
[Choosing test coverage](../../docs/development.md#choosing-test-coverage) for
when to add one.

## Run the flows

`npm run test:e2e` builds and runs everything. After a build, run
`npx playwright test <spec>` for one file, or `--list` to see what each flow
checks. In a sandbox, allow localhost TCP listeners and browser processes.

Failures keep traces and screenshots in `test-results/`, which CI uploads.
Inspect a trace with `npx playwright show-trace <trace.zip>`. A failed streamed
reply flow also saves `chat-scroll.json`, with Chat's scroll position at each
event. Give concurrent runs distinct `--output` directories, so one can't delete
another's results.

## State setup

- One flow covers login and explicit project registration in full. Other flows
  log in and register through the public HTTP endpoints, sharing cookies with
  their fresh browser context, then open the registered project through the
  console URL. The registration flow checks project-picker selection.
- Reloads establish persistence. Playwright routing drops responses, and closing
  the service's open connections drops the event stream.
- Most services run inside their Playwright worker process. The recovery flow
  runs the development fixture service as a separate process, crashes it and
  reopens the same data directory on the same port.
- Suites configure the fixture worker with `test.use({ fixtureProvider })`, for
  example to fail provider session deletion.
- Default browser fixtures skip incidental thinking and reply pacing. Explicit
  scenario timing markers still apply. `streaming-fixtures.ts` holds reply
  chunks while the browser checks partial content, then releases the next chunk
  through real SSE delivery. Use these checkpoints when a test needs an
  observable stream. `first-reply-fixtures.ts` holds the first task before its
  reply so tests can switch tasks or disconnect before completion. Held workers
  remain interruptible during cleanup.
- Wait for mutations to finish before reloading. A modal that hides background
  content from role queries doesn't prove that the mutation succeeded.
- Functional flows use reduced motion by default. Before measuring an animated
  control, call `waitForMotionToFinish` on the element that moves or fades.

## Performance

Compare runs with the same build, trace settings, CPUs and browser. Use
`npx playwright test --workers=1 --reporter=json` for serial costs, then the
default worker count. Add `--repeat-each=3` to check repeatability. Measure
focused suites apart from `npm test`, which runs other checks at the same time.

## Coverage limits

- Focused component tests own large file previews, clipboard handoff and theme
  presentation.
- See `tests/integration/service/` for launcher behavior and
  `tests/integration/package/` for package installs.
- Browser flows run desktop Chromium only.
- The fake worker establishes routing and persistence. It does not establish
  native Claude permissions, live Codex placement or host message delivery. Use
  [UI verification](../../docs/ui-verification.md) and
  [Worker verification](../../docs/worker-verification.md) for those.
