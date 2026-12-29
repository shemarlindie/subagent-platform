import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vitest";

import { readyClaudeCli } from "../../../../../tests/support/claude-cli.ts";
import { context } from "./claude-test-harness.ts";
import { ClaudeAgentProvider } from "./provider.ts";

test("Claude records a late transcript and skips ambiguous copies as session IDs change", async () => {
  const { c, sessions, data } = await context();
  const project = join(data, "claude", "projects", "project");
  const other = join(data, "claude", "projects", "other");
  await mkdir(project, { recursive: true });
  await mkdir(other);
  const first = join(project, "session-a.jsonl");
  await writeFile(join(project, "session-b.jsonl"), "");
  const third = join(project, "session-c.jsonl");
  await writeFile(third, "");
  await writeFile(join(other, "session-b.jsonl"), "copy");

  c.task.session_id = "session-b";
  c.task.session_state_ref = join(project, "session-b.jsonl");

  const launch = (() =>
    Object.assign(
      (async function* () {
        // A resumed ID keeps the transcript the service already verified.
        yield { type: "system", subtype: "status", session_id: "session-b" };

        yield {
          type: "stream_event",
          session_id: "session-a",
          parent_tool_use_id: null,
          event: { type: "message_start", message: { id: "message-1" } },
        };

        await writeFile(first, "");

        for (const session_id of [
          "session-a",
          "session-a",
          "session-b",
          "session-c",
        ]) {
          yield {
            type: "stream_event",
            session_id,
            parent_tool_use_id: null,
            event: {
              type: "content_block_delta",
              delta: { type: "text_delta", text: "Text" },
            },
          };
        }

        yield {
          type: "result",
          session_id: "session-c",
          subtype: "success",
          is_error: false,
          result: "Reply",
          usage: {},
        };
      })(),
      { close() {} },
    )) as unknown as ConstructorParameters<typeof ClaudeAgentProvider>[0];

  const provider = new ClaudeAgentProvider(launch, readyClaudeCli);

  expect(await provider.run(c, "Prompt")).toEqual({
    reply: "Reply",
  });

  // Don't guess which copy belongs to the task.
  expect(sessions).toEqual([
    { id: "session-a", ref: undefined },
    { id: "session-a", ref: first },
    { id: "session-b", ref: undefined },
    { id: "session-c", ref: third },
  ]);
});
