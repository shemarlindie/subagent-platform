import { testHost } from "../../../../../../tests/support/helpers.ts";
import type { RunContext } from "../../providers/types.ts";
import { input, PromptRecorder, setup } from "./control-test-harness.ts";

/** Hold the first reply and any specified later turns. Wait for the first checkpoint. */
export async function startHeldTask(
  description?: string,
  ...laterTurns: number[]
) {
  const turns = new TurnCheckpoints(1, ...laterTurns);
  const recorder = new PromptRecorder({ beforeReply: turns.beforeReply });
  const harness = await setup(recorder);
  const { c, repo } = harness;
  const task = await c.start("alice", input(repo, description), testHost);
  const context = await turns.ready();

  return { ...harness, task, context, recorder, turns };
}

/** Holds named turns until the test releases them or task control interrupts. */
export class TurnCheckpoints {
  private readonly turns = new Map<
    number,
    {
      ready: ReturnType<typeof Promise.withResolvers<RunContext>>;
      finished: ReturnType<typeof Promise.withResolvers<void>>;
    }
  >();

  constructor(...turns: number[]) {
    for (const turn of turns) {
      this.turns.set(turn, {
        ready: Promise.withResolvers<RunContext>(),
        finished: Promise.withResolvers<void>(),
      });
    }
  }

  beforeReply = async (context: RunContext) => {
    const checkpoint = this.turns.get(context.task.turn);
    if (!checkpoint) return;
    checkpoint.ready.resolve(context);
    await checkpoint.finished.promise;
  };

  /** The provider context at the held reply, before the fixture takes steers. */
  ready(turn = 1) {
    return this.checkpoint(turn).ready.promise;
  }

  release(turn = 1) {
    this.checkpoint(turn).finished.resolve();
  }

  private checkpoint(turn: number) {
    const checkpoint = this.turns.get(turn);
    if (!checkpoint) throw new Error(`Turn ${turn} has no checkpoint`);

    return checkpoint;
  }
}
