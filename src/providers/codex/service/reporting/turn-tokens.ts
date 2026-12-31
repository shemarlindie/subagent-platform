import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

import { z } from "zod";

import { logError } from "../../../../core/service/platform/logging/logger.ts";
import type { TurnTokens } from "../../../../core/shared/tasks/model.ts";
import type { ConnectedTurn } from "../runtime/turn-context.ts";

const RECORD = "token_usage_record";

const usageRecord = z.object({
  root_turn_id: z.string(),
  usage: z
    .object({
      input_tokens: z.number(),
      cached_input_tokens: z.number(),
      cache_write_input_tokens: z.number(),
      output_tokens: z.number(),
    })
    .transform((usage) => ({
      input:
        usage.input_tokens -
        usage.cached_input_tokens -
        usage.cache_write_input_tokens,
      cache_read: usage.cached_input_tokens,
      cache_write: usage.cache_write_input_tokens,
      output: usage.output_tokens,
    }))
    .refine((usage) => Math.min(...Object.values(usage)) >= 0),
});

/** Reads a session file's usage records, one for each model response. */
async function* usageRecords(path: string) {
  for await (const line of createInterface({ input: createReadStream(path) })) {
    // Session files can be large, and few lines are records.
    if (!line.includes(RECORD)) continue;
    const { type, payload } = JSON.parse(line);
    if (type === RECORD) yield usageRecord.parse(payload);
  }
}

/**
 * Records what each of `rootTurns`, service turns by native ID, has used.
 * `running` marks counts taken while children can still add to them.
 *
 * Codex's live totals leave out compaction, so this reads the session files. A
 * child's records name the root turn it worked for. Codex writes them before it
 * reports a turn complete.
 */
export async function recordTokens(
  { ctx, state }: Pick<ConnectedTurn, "ctx" | "state">,
  rootTurns: Record<string, number>,
  running = false,
) {
  try {
    const { session_state_ref } = ctx.task;
    if (!session_state_ref) throw new Error("Missing Codex session file.");
    const used = new Map<number, TurnTokens>();

    for (const path of [session_state_ref, ...state.childFiles.values()]) {
      if (!path) continue;

      for await (const { root_turn_id, usage } of usageRecords(path)) {
        const turn = rootTurns[root_turn_id];
        if (!turn) continue;

        const total = used.get(turn) ?? {
          input: 0,
          cache_read: 0,
          cache_write: 0,
          output: 0,
        };

        total.input += usage.input;
        total.cache_read += usage.cache_read;
        total.cache_write += usage.cache_write;
        total.output += usage.output;
        used.set(turn, total);
      }
    }

    const lostChild = [...state.childFiles.values()].includes(undefined);

    for (const [turn, tokens] of used) {
      // Unreadable history can hide a child.
      if (running || lostChild || state.missingHistory?.has(turn)) {
        tokens.partial = true;
      }

      ctx.tokensUsed(tokens, turn);
    }
  } catch (error) {
    // The turn keeps any earlier count, which stays partial.
    logError("provider.turn_tokens_failed", error, {
      provider: "codex",
      task_id: ctx.task.id,
    });
  }
}
