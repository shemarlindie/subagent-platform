import type {
  Task,
  TaskMessage,
} from "../../../src/core/shared/tasks/model.ts";
import {
  at,
  settingOptions,
  taskBase,
  timestamps,
} from "./scenario-context.ts";
import { begin, rateLimit, Timeline } from "./timeline.ts";

// --- Long run: more events than the activity view keeps (EVENT_TAIL_SIZE) ----
const longReply = `Converted the remaining 18 test files to the new runner. \`npm test\` now passes for all 36 files.

The legacy runner can be removed once CI has run twice.`;

const longFirstReply = `Converted the first 18 test files to the new runner. \`suite-17.test.ts\` failed once, so I isolated its setup.`;

const longFollowUp = "Convert the remaining test files too.";

const long = new Timeline("preview-long", at(110), 10000);
begin(long, ["Read", "Edit", "Bash"]);

// Two turns, so the first one falls outside the activity window and View
// activity reads it on its own.
function convert(i: number) {
  const file = `tests/suite-${i}.test.ts`;
  if (i % 12 === 0) rateLimit(long);

  if (i === 18) {
    long.sdk(
      {
        type: "system",
        subtype: "compact_boundary",
        compact_metadata: {
          trigger: "auto",
          pre_tokens: 88000,
          post_tokens: 9000,
        },
      },
      undefined,
      { context_tokens_after: 28000 },
    );
  }

  long.ticks(40 + i, 120 + i);
  long.think(`Next up: ${file}. Check the imports before converting.`);
  long.say(`Converting ${file} to the new runner.`);

  long.tool(
    "Read",
    { file_path: file },
    `1\timport { test } from "legacy-runner";\n2\ttest("suite ${i}", () => {});`,
    { progress: [1] },
  );

  if (i % 3 === 0) {
    long.tool(
      "Edit",
      {
        file_path: file,
        old_string: 'from "legacy-runner"',
        new_string: 'from "new-runner"',
      },
      `The file ${file} has been updated.`,
      { progress: [1] },
    );
  }

  if (i % 5 === 0 || i === 17) {
    long.tool(
      "Bash",
      { command: `npm test -- ${file}` },
      i === 17
        ? `FAIL ${file}\n  shared state leaked from another test`
        : `PASS ${file}`,
      { progress: [2, 4], error: i === 17 },
    );
  }
}

for (let i = 0; i < 18; i++) convert(i);
long.finish(longFirstReply, 1, { duration_ms: 180000, total_cost_usd: 0.81 });

long.add(
  "task.instruction",
  {
    message_id: "msg_preview_long_1",
    message: longFollowUp,
    from: "user",
    delivery: "queue",
  },
  200,
);

long.startTurn(2);
long.user(longFollowUp);
for (let i = 18; i < 36; i++) convert(i);
long.finish(longReply, 2, { duration_ms: 360000, total_cost_usd: 1.56 });

// --- Many turns: 15 turns and about 580 events, so most turns fall outside
// the activity window and View activity reads them on their own. ------------
const manyTurnModules = [
  "auth",
  "billing",
  "search",
  "uploads",
  "webhooks",
  "reports",
  "exports",
  "sessions",
  "sessions",
  "notifications",
  "audit-log",
  "rate-limits",
  "feature-flags",
  "invoices",
  "teams",
];

const manyTurnRequest = (turn: number) =>
  turn === 9
    ? "Try the sessions client again; the test server is back up."
    : `Now move the ${manyTurnModules[turn - 1]} client onto the retry wrapper.`;

/** The follow-up that starts `turn`, from turn 2 on. */
const manyTurnFollowUp = (turn: number): TaskMessage => ({
  id: `msg_preview_many_turns_${turn}`,
  message: manyTurnRequest(turn),
  from: "user",
});

const manyTurns = new Timeline("preview-many-turns", at(112), 4000);
begin(manyTurns, ["Read", "Edit", "Bash"]);

for (const [index, module] of manyTurnModules.entries()) {
  const turn = index + 1;
  const file = `src/api/${module}-client.ts`;

  if (turn > 1) {
    const followUp = manyTurnFollowUp(turn);

    manyTurns
      .add(
        "task.instruction",
        {
          message_id: followUp.id,
          message: followUp.message,
          from: "user",
          delivery: "queue",
        },
        60000,
      )
      .startTurn(turn)
      .user(followUp.message);
  }

  if (turn === 6) rateLimit(manyTurns);

  // Three passes per turn: the client, its test, then the client again.
  for (const target of [file, file.replace(".ts", ".test.ts"), file]) {
    manyTurns.ticks(30 + turn, 90 + turn);
    manyTurns.think(`Check how ${target} handles failed requests.`);
    manyTurns.say(`Updating ${target}.`);

    manyTurns.tool(
      "Read",
      { file_path: target },
      `1\texport async function request() {\n2\t  return fetch(url);\n3\t}`,
      { progress: [1] },
    );

    manyTurns.tool(
      "Edit",
      {
        file_path: target,
        old_string: "return fetch(url);",
        new_string: "return withRetry(() => fetch(url));",
      },
      `The file ${target} has been updated.`,
    );
  }

  const failed = turn === 8;

  manyTurns.tool(
    "Bash",
    { command: `npm test -- ${module}` },
    failed
      ? `FAIL src/api/${module}-client.test.ts\n  connect ECONNREFUSED 127.0.0.1:4010`
      : `PASS src/api/${module}-client.test.ts`,
    { progress: [2, 4], error: failed },
  );

  if (failed) {
    manyTurns
      .turnEnded(turn, "failed", 52000, 0.09)
      .add(
        "task.failed",
        { error: "The test server refused connections." },
        200,
      );
  } else {
    manyTurns.finish(
      `Moved the ${module} client onto the retry wrapper; its tests pass.`,
      turn,
      { duration_ms: 40000 + turn * 3000, total_cost_usd: 0.05 + turn * 0.01 },
    );
  }
}

export const longActivityTasks: Task[] = [
  {
    ...taskBase,
    id: "preview-long",
    title: "Convert the test suite to the new runner",
    description:
      "Convert every test file to the new runner API and run each one after editing it.",
    worker_profile: "implementer",
    provider_options: settingOptions(),
    profile_instructions:
      "Run the linter before replying.\nKeep summaries under ten lines.",
    status: "completed",
    turn: 2,
    runtime_ms: 540000,
    cost_usd: 2.37,
    ...timestamps(110, 9),
  },
  {
    ...taskBase,
    id: "preview-many-turns",
    title: "Move the API clients onto the retry wrapper",
    description:
      "Wrap each API client's requests in the shared retry helper and run its tests.",
    worker_profile: "implementer",
    status: "completed",
    turn: 15,
    runtime_ms: 1290000,
    cost_usd: 1.95,
    ...timestamps(112, 30),
  },
];

export const longActivityTimelines = [long, manyTurns];
