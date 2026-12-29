import { RunError } from "../../providers/run-error.ts";
import type { Provider } from "../../providers/types.ts";
import type { ActiveTurn } from "./active-turn.ts";
import { checkCostBudget } from "./budget.ts";
import type { Control } from "./control.ts";
import { verifyLaunch } from "./project-launch.ts";
import { runContext } from "./run-context.ts";
import { measureTaskWait } from "./timing.ts";
import { clearSession, startTurn, turnPrompt } from "./turn-startup.ts";

/** Runs one turn. */
export async function runTaskTurn(
  c: Control,
  a: ActiveTurn,
  provider: Provider,
  begin: number,
) {
  const t = a.task;
  const signal = a.abort.signal;
  const newSession = await startTurn(c, a, provider, begin);
  checkCostBudget(t);

  const { text: prompt, command } = await turnPrompt(
    c,
    t,
    provider,
    newSession,
    signal,
  );

  await verifyLaunch(c, t, provider);
  signal.throwIfAborted();
  // The first launch verified the selected alias. Follow-ups use the canonical checkout.
  delete t.checkout_alias;

  const ctx = runContext(c, a, provider);
  ctx.command = command;

  const dispatch = (text: string) => {
    a.prompted = true;

    return provider.run(ctx, text);
  };

  const run = async () => {
    try {
      return await dispatch(prompt);
    } catch (error) {
      if (!(error instanceof RunError)) throw error;

      // A refused command is consumed. A later message must not retry it as instructions.
      if (command && error.code === "start_rejected") {
        throw new RunError("command_rejected", error.message);
      }

      if (error.code !== "session_missing" || !provider.retainsExecution) {
        throw error;
      }

      delete t.retry_pending;
      // Consume a command that needs the lost session. Keep ordinary input until the new launch.
      a.prompted = !!command;
      if (command) throw new RunError("command_needs_session");

      clearSession(t);
      const fallback = c.prompts.sessionPrompt(t);

      c.store.transaction(() => {
        c.store.save(t);

        c.store.event(t, "task.session_started", {
          reason: "session_unavailable",
        });
      });

      await verifyLaunch(c, t, provider);
      signal.throwIfAborted();

      return dispatch(fallback);
    }
  };

  return measureTaskWait("provider_run", { task_id: t.id, turn: t.turn }, run, {
    signal,
    end: () => ({ input_wait_ms: a.input.waitedMs }),
  });
}
