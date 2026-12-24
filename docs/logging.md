# Logging and diagnostics

Use this guide to find out why the service, sign-in or a task failed, to see
where time goes, and to add logging. Logs stay on your computer, and the plugin
sends no telemetry.

## Diagnose a problem

Open the [service data directory](configuration.md#environment-variables),
`~/.local/share/subagent-platform` by default, and start with `service.jsonl`
around the time of the failure.

| Problem                               | Look for                                                                                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The service didn't start              | `service.log`, for errors before structured logging starts. Then `service.starting` and `service.ready`.                                                   |
| The service stopped                   | `service.stopping`, with the `signal` and the `active_tasks` it interrupted. `idle` means nothing was using it. `service.crashed` is in `service.log`.     |
| A tool or panel request failed        | `tool.completed`. `rejected` means validation, access or policy refused it, and `failed` is unexpected. Match a response's `X-Request-Id` to `request_id`. |
| A task failed                         | `task.execution_completed` for the status, and `task.execution_failed` for error details when there are any. Filter by `task_id`.                          |
| Claude refused to start               | `provider.startup_refused`, with Claude Code's reason code.                                                                                                |
| Codex or Claude Code lost the service | The app's MCP log, for `Proxy stopping:`, `Proxy transport error:` and `Proxy tool failed:`. Codex desktop keeps it in `~/.codex/logs_2.sqlite`.           |

`instance_id` changes each time the service starts, so it separates restarts.

For more detail, start the service with `SUBAGENT_PLATFORM_LOG_LEVEL=debug`.
That adds successful reads, health checks and HTTP 401 and 403 responses.

Review logs before you share them. They leave out messages and credentials, but
can contain local file paths.

### Missing or wrong credentials

`auth.rejected` gives a reason:

| Reason                       | Meaning and action                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `missing_credentials`        | The API request supplied neither a usable bearer credential nor session. Check the client's authentication configuration.                       |
| `invalid_bearer`             | An Authorization header was present and authentication failed. Check that the client and service use the same token override or data directory. |
| `invalid_or_expired_session` | A cookie was present and authentication failed. Sign in again, especially after a service restart.                                              |
| `missing_token`              | Console login supplied no token. Enter the configured admin token.                                                                              |
| `invalid_token`              | Console login supplied a rejected token. Check the service's token source.                                                                      |

`origin_denied`, `csrf_header_missing` and `admin_bearer_required` mean the
request came from the wrong origin, lacked the console's protection header, or
used a session where the endpoint needs the admin token.

The service logs the first 20 rejections a minute and counts the rest in
`auth.rejections_suppressed`. See [Admin token](configuration.md#admin-token).

### Managed policy limits

| Event                                                                                                                        | Meaning                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider.policy_read`                                                                                                       | What Claude discovery found: policy source, blocked choices, allowed models, and the model and reasoning an idle session runs. `settings_read: false` means whether policy applies is unknown. |
| `provider.policy_read_failed`, `provider.policy_source_failed`, `provider.settings_read_failed`, `provider.discovery_failed` | Why the panel may show no policy locks.                                                                                                                                                        |
| `provider.policy_rejected`                                                                                                   | A permission profile or mode, model or reasoning level refused at start, and why.                                                                                                              |
| `provider.startup_refused`                                                                                                   | Claude Code's reason code when it refused to start, such as for a sign-in pin.                                                                                                                 |
| `provider.settings_limited`                                                                                                  | A permission profile or mode, model or reasoning level that differs from the request.                                                                                                          |

## Files and retention

| File            | Purpose                                                                       | Rotation                                |
| --------------- | ----------------------------------------------------------------------------- | --------------------------------------- |
| `service.jsonl` | Structured service, HTTP, authentication, tool and task events                | 5,000,000 bytes per file, three backups |
| `timing.jsonl`  | Task phases, queue and input waits, and panel call durations                  | 5,000,000 bytes per file, one backup    |
| `service.log`   | Launcher-captured service stdout and stderr, including early startup failures | Best effort at startup, one backup      |

The JSON files hold one record per line, and `.1` is the newest backup. Logging
never blocks a request, so records can be lost. `logging.dropped` counts them.

`service.log` fills only when the plugin starts the service. `npm run dev` and
`npm start` write to the terminal.

## Measure performance

Start with where the time went:

| Question                         | Record                                                                                                                  |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Was the worker slow?             | `provider_run` in `timing.jsonl`. Claude also logs `provider.first_event`, `provider.first_text` and `provider.result`. |
| Did the task wait to start?      | `queue_wait` in `timing.jsonl`. `capacity_ms` is the part spent with every slot in use.                                 |
| Did it wait for an answer?       | `input_wait` in `timing.jsonl`, and `input_wait_ms` on `provider_run`.                                                  |
| Which step of the turn was slow? | The other phases in `timing.jsonl`, below.                                                                              |
| Was the service overloaded?      | `service.resources`, sampled every 60 seconds: memory, CPU time and event loop delay.                                   |
| Were database reads slow?        | `storage.read_summary`, with `slow_count` for reads over 50 ms. `storage.read` at `debug`.                              |
| Is a turn storing too much?      | `task.event_storage`, for events and bytes written in one turn.                                                         |
| Was the panel slow?              | `transport` and the panel load records in `timing.jsonl`.                                                               |

### Task phases

Each `task.timing` record in `timing.jsonl` has a `phase`, `duration_ms` and
`outcome`, plus `task_id` and `turn` for work in a turn. The log level doesn't
affect them.

| Phase                   | Measures                                                       |
| ----------------------- | -------------------------------------------------------------- |
| `send_storage`          | Storing an accepted message                                    |
| `repository_validation` | Checking that the repository is still approved                 |
| `scheduler_scan`        | One scheduling pass over queued and waiting tasks              |
| `queue_wait`            | Waiting to start, once the task is ready for its next turn     |
| `workspace_preparation` | Creating or reusing the workspace, including Git worktree work |
| `session_selection`     | Choosing to resume or start a session                          |
| `prompt_assembly`       | Building the turn's prompt                                     |
| `provider_run`          | The worker's run, through its reply or failure                 |
| `input_wait`            | One permission or question request waiting for an answer       |
| `interrupt_shutdown`    | Stopping a running turn                                        |
| `transport`             | A panel message send or interrupt, measured by the panel       |
| `archive_cleanup`       | Removing archived tasks' worktrees                             |

[`panel-timing.ts`](../src/core/shared/tasks/panel-timing.ts) defines the
panel's load phases and counts.

### Read the numbers correctly

- Don't add phases together. They nest inside tool, HTTP and run durations, and
  the panel's `fetch` includes `decode`.
- `provider_run` minus `input_wait_ms` still includes network, model and tool
  time. It isn't compute time.
- To follow one message from the panel to the service, join on `instance_id`,
  `task_id` and `send_ref`. Compare durations between the two and ignore
  timestamps, because the panel reports in batches.
- `ui_timed_out` marks a call the panel stopped waiting for. The duration runs
  until the call settled.
- Work still open when the service stops has no record. A missing
  `provider.result` can mean the run ended before the worker returned one.
- `service.resources` covers only the service process, not the workers.

## Add diagnostics

Logging helpers live in `src/core/service/platform/logging`. Features choose
their own event names and fields.

| Helper                                | Use for                                                              |
| ------------------------------------- | -------------------------------------------------------------------- |
| `logEvent(level, event, fields)`      | Stable event names with curated scalar metadata.                     |
| `logError(event, error, fields)`      | Failures.                                                            |
| `withLogContext`                      | Bounded asynchronous correlation.                                    |
| `measureTaskWait`, `recordTaskTiming` | Task timing, in `src/core/service/features/tasks/runtime/timing.ts`. |

- Log lifecycle transitions and summaries that explain a failure or measure
  useful work. Don't log every streaming delta.
- Measure durations with `performance.now()`.
- Start background task execution with `{ inherit: false }` so it drops the
  caller's request context.
- Pass identifiers, statuses, counts and durations. Never pass request bodies,
  prompts, replies, tool arguments, credentials, repository contents or raw
  error messages.

The logger redacts suspicious field names, credentials and bearer strings and
truncates text, but only as a backstop. `logError` keeps an error's type,
category, code and stack frames, and omits its message. Raw stdout and stderr
and the opt-in mention-search logs skip these rules.
