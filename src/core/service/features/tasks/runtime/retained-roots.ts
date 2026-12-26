import type { Provider, RunContext } from "../../providers/types.ts";
import type { ActiveTurn } from "./active-turn.ts";
import { runtimeDeadline } from "./budget.ts";
import type { Control } from "./control.ts";
import { verifyLaunch } from "./project-launch.ts";
import {
  deliverNext,
  finishSteers,
  queueSnapshot,
  recordQueueChange,
} from "./queue.ts";
import { publishTurn, rootReply } from "./turn-outcome.ts";
import { countTurn } from "./turn-startup.ts";

/** Finishes and starts root turns on an execution that still owns descendants. */
export function retainedRoots(
  control: Control,
  provider: Provider,
  active: ActiveTurn,
): Pick<NonNullable<RunContext["execution"]>, "publishRoot" | "nextRoot"> {
  const { store, changes, prompts } = control;
  const { task } = active;
  let needsNewServer = false;
  const queued = () => (task.queue_paused ? undefined : task.queue[0]);

  return {
    publishRoot(output, completedAt) {
      if (task.root_finished_at) return;
      const start = task.run_started_at;
      if (!start) throw new Error("Missing start time for the retained turn.");

      store.taskTransaction(task, () => {
        const before = queueSnapshot(task);

        finishSteers(task);
        recordQueueChange(store, task, before);

        active.promptReceived();

        publishTurn(store, task, rootReply(active, output), {
          turn: task.turn,
          outcome: "completed",
          runtime_ms: Math.max(0, completedAt - Date.parse(start)),
          cost_usd: null,
        });

        store.database.afterCommit(() => {
          control.drafts.clear(task.id);
          delete active.wrap_up;
        });

        task.root_finished_at = new Date(completedAt).toISOString();
        store.save(task);
      });
    },
    async nextRoot() {
      if (needsNewServer || !queued()) return;

      try {
        await verifyLaunch(control, task, provider);
      } catch {
        // The scheduler will recheck the queued message after this server retires.
        needsNewServer = true;

        return;
      }

      // A message can be reordered or cancelled during the check.
      const next = queued();

      if (
        !task.root_finished_at ||
        control.stopped ||
        !next ||
        !control.approved(task) ||
        active.abort.signal.aborted
      ) {
        return;
      }

      const start = Date.now();
      let deadline: number | null = null;

      const root = store.taskTransaction(task, () => {
        const before = queueSnapshot(task);

        if (!task.run_started_at) {
          throw new Error("Missing retained turn or follow-up.");
        }

        task.runtime_ms += Math.max(0, start - Date.parse(task.run_started_at));

        task.run_started_at = new Date(start).toISOString();
        // A spent budget throws here, which leaves the message queued.
        deadline = runtimeDeadline(task, start);
        countTurn(task);
        delete task.root_finished_at;
        changes.clearTurn(task);
        store.event(task, "task.started", { turn: task.turn });
        deliverNext(store, task);

        const submission = prompts.resumedInput(task, provider);

        recordQueueChange(store, task, before);
        store.save(task);

        return {
          submissionId: store.messages.submissionId(task.id) ?? next.id,
          submission,
        };
      });

      // The new root turn's limits apply once it is saved. The armed timer reads the new deadline.
      active.prompted = true;
      active.deadline = deadline;

      return root;
    },
  };
}
