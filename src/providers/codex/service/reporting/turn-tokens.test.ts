import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, onTestFinished, vi } from "vitest";

import type { ConnectedTurn } from "../runtime/turn-context.ts";
import { recordTokens } from "./turn-tokens.ts";

it("adds up each turn's responses from the main agent's and its children's session files", async () => {
  const folder = await mkdtemp(join(tmpdir(), "codex-tokens-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));

  const session = async (name: string, ...rootTurns: string[]) => {
    const records = rootTurns.map((root_turn_id) => ({
      type: "token_usage_record",
      payload: {
        root_turn_id,
        usage: {
          input_tokens: 100,
          cached_input_tokens: 70,
          cache_write_input_tokens: 20,
          output_tokens: 5,
        },
      },
    }));

    const path = join(folder, name);

    await writeFile(
      path,
      [{ type: "session_meta" }, ...records]
        .map((line) => JSON.stringify(line) + "\n")
        .join(""),
    );

    return path;
  };

  const tokensUsed = vi.fn();
  const root = await session("root.jsonl", "older", "first", "first", "second");
  const child = await session("child.jsonl", "first");

  const childFiles = new Map<string, string | undefined>([["child", child]]);

  const read = () =>
    recordTokens(
      {
        ctx: { task: { id: "task", session_state_ref: root }, tokensUsed },
        state: { childFiles },
      } as unknown as ConnectedTurn,
      { first: 2, second: 3 },
    );

  await read();

  const first = { input: 30, cache_read: 210, cache_write: 60, output: 15 };
  const second = { input: 10, cache_read: 70, cache_write: 20, output: 5 };

  expect(tokensUsed.mock.calls).toEqual([
    [first, 2],
    [second, 3],
  ]);

  // Codex can't find a child, so the counts could be short.
  tokensUsed.mockClear();
  childFiles.set("lost", undefined);
  await read();

  expect(tokensUsed.mock.calls).toEqual([
    [{ ...first, partial: true }, 2],
    [{ ...second, partial: true }, 3],
  ]);

  // A changed record format keeps the earlier count.
  tokensUsed.mockClear();
  await writeFile(child, '{"type":"token_usage_record","payload":{}}\n');
  await read();
  expect(tokensUsed).not.toHaveBeenCalled();
});
