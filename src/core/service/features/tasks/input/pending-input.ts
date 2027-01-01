import { randomUUID } from "node:crypto";

import { z } from "zod";

import type { InputAuthority, Task } from "../../../../shared/tasks/model.ts";
import { providerUnavailable } from "../../providers/registration.ts";
import type { ProviderTaskPolicy } from "../../providers/task-policy.ts";
import type { RunContext } from "../../providers/types.ts";
import {
  recordTaskTiming,
  timingOutcome,
  type TimingOutcome,
} from "../runtime/timing.ts";
import { decideRequest } from "../storage/input-requests.ts";
import type { Store } from "../storage/store.ts";

type InputDecision = Awaited<ReturnType<RunContext["input"]>> & {
  authority: InputAuthority;
};

/** Why an answer fails when it doesn't fit what the task waits for. */
export const UNEXPECTED_ANSWER =
  "The task isn't waiting for this answer. Check its current request.";

/** Release the input shown to the user. */
export function clearPendingInput(task: Task) {
  delete task.pending_input;
  delete task.waiting_reason;
}

/** A question's answers, keyed by question, as Claude's AskUserQuestion takes them. */
const questionAnswers = z.record(z.string(), z.string());

/** Cancel a queued input without letting later requests bypass its predecessor. */
async function waitForInputSlot(previous: Promise<void>, signal: AbortSignal) {
  const interrupted = Promise.withResolvers<never>();
  const abort = () => interrupted.reject(new Error("Input interrupted"));
  if (signal.aborted) abort();
  signal.addEventListener("abort", abort, { once: true });

  try {
    await Promise.race([previous, interrupted.promise]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

/** Serializes a turn's pending requests and resumes the worker when answered. */
export class PendingInput {
  private tail = Promise.resolve();
  private resolveInput?: (decision: InputDecision) => void;

  /** Finished user waits; serialization keeps them from overlapping. */
  private waited = 0;
  private waitingSince?: number;

  /** How long this turn's requests have waited for the user so far. */
  get waitedMs() {
    const current =
      this.waitingSince === undefined
        ? 0
        : performance.now() - this.waitingSince;

    return this.waited + current;
  }

  constructor(
    private task: Task,
    private store: Store,
    /** Absent when the task's provider is no longer enabled, so its turn fails. */
    private policy: ProviderTaskPolicy | undefined,
    private abortSignal: AbortSignal,
  ) {}

  /** Records who decided the request, with a question's answers, and resumes the worker. */
  submit(decision: InputDecision) {
    if (!this.resolveInput) {
      throw new Error(UNEXPECTED_ANSWER);
    }

    this.resolveInput(decision);
  }

  request: RunContext["input"] = async (
    tool,
    input,
    signal,
    presentation,
    requiredDecider,
  ) => {
    const t = this.task;

    const inputSignal = signal
      ? AbortSignal.any([this.abortSignal, signal])
      : this.abortSignal;

    if (inputSignal.aborted) throw new Error("Input interrupted");

    const policy = this.policy;
    if (!policy) throw new Error(providerUnavailable(t.provider));
    const kind = policy.inputKind(tool);

    const approved =
      kind === "question" ? undefined : policy.decideInput(t, tool);

    if (approved !== undefined) {
      this.store.event(t, "agent.permission_decided", {
        tool,
        input,
        approval_mode: t.approval_mode ?? "ask_user",
        approved,
        authority: "policy",
      });

      return {
        approved,
        message: approved
          ? undefined
          : "Execution denied by task approval mode",
      };
    }

    const previous = this.tail;
    const slot = Promise.withResolvers<void>();
    this.tail = previous.then(() => slot.promise);

    const requested = performance.now();
    // Only the request holding the slot owns the shared waiting clock.
    let shown: number | undefined;
    let outcome: TimingOutcome = "success";

    try {
      await waitForInputSlot(previous, inputSignal);
      inputSignal.throwIfAborted();
      const id = randomUUID();

      this.store.taskTransaction(t, () => {
        t.status = "waiting";

        t.waiting_reason =
          kind === "question" ? "waiting_for_user" : "waiting_for_permission";

        t.pending_input = {
          id,
          ...(requiredDecider && { required_decider: requiredDecider }),
          tool,
          kind,
          input,
          ...(presentation && { presentation }),
        };

        this.store.save(t);

        this.store.event(t, "agent.input_required", {
          request: t.pending_input,
        });
      });

      shown = this.waitingSince = performance.now();

      const response = await new Promise<InputDecision | undefined>(
        (resolve) => {
          const onAbort = () => {
            this.resolveInput = undefined;
            resolve(undefined);
          };

          this.resolveInput = (decision) => {
            this.saveDecision(decision);
            inputSignal.removeEventListener("abort", onAbort);
            this.resolveInput = undefined;
            resolve(decision);
          };

          if (inputSignal.aborted) onAbort();
          else inputSignal.addEventListener("abort", onAbort, { once: true });
        },
      );

      if (response) return response;

      if (t.pending_input?.id === id) {
        clearPendingInput(t);
        t.status = "running";
        this.store.save(t);
      }

      throw new Error("Input interrupted");
    } catch (error) {
      outcome = timingOutcome(error, inputSignal);
      throw error;
    } finally {
      if (shown !== undefined) this.waitingSince = undefined;
      slot.resolve();
      this.recordWait(kind, outcome, requested, shown);
    }
  };

  private saveDecision({ approved, input, authority }: InputDecision) {
    const t = this.task;
    const request = t.pending_input;
    if (!request) throw new Error(UNEXPECTED_ANSWER);

    const answers =
      request.kind === "question" && approved
        ? questionAnswers.safeParse(input?.answers).data
        : undefined;

    this.store.taskTransaction(t, () => {
      // Before the save, which dismisses a request left open.
      decideRequest(
        this.store.database.orm,
        request.id,
        approved,
        authority,
        answers,
      );

      clearPendingInput(t);
      t.status = "running";
      this.store.save(t);

      this.store.event(t, "agent.input_decision", {
        request_id: request.id,
        approved,
        authority,
        ...(answers && { answers }),
      });

      this.store.event(t, "agent.input_submitted", {
        approved,
      });
    });
  }

  /**
   * Records one request's wait for the user, from when it was shown, and how
   * long it waited before that behind earlier requests.
   */
  private recordWait(
    kind: string,
    outcome: TimingOutcome,
    requested: number,
    shown: number | undefined,
  ) {
    const ended = performance.now();
    const waited = shown === undefined ? 0 : ended - shown;
    this.waited += waited;

    recordTaskTiming({
      phase: "input_wait",
      task_id: this.task.id,
      turn: this.task.turn,
      input_kind: kind,
      outcome,
      duration_ms: waited,
      queued_ms: (shown ?? ended) - requested,
    });
  }
}
