import type { TurnChanges } from "../../changes/turn-changes.ts";
import type { Event } from "../../events/types.ts";
import type { TaskEventPayloadMap } from "../event-contract.ts";

/** A restarted service knows the turn was interrupted, but not its duration. */
export type TurnOutcome = Omit<
  TaskEventPayloadMap["task.turn_ended"],
  "runtime_ms"
> & {
  kind: "outcome";
  id: string;
  event_id: number;
  timestamp: string;
  runtime_ms: number | null;
  error?: string;
  changes?: TurnChanges;
};

/** Index outcomes by their event and late file updates by the turn that owns them. */
export function turnResults(events: Event[]) {
  const outcomes = new Map<number, TurnOutcome>();
  const updates = new Map<number, number>();
  let active: number | undefined;

  for (const { id, timestamp, view } of events) {
    if (view.kind !== "known") continue;
    if (view.type === "task.started") active = view.data.turn;

    if (view.type === "task.files_updated") {
      updates.set(view.data.service_turn, id);
    }

    let end;

    if (view.type === "task.turn_ended") {
      end = view.data;
    } else if (
      view.type === "task.interrupted" &&
      view.data.reason === "service_restart"
    ) {
      const turn = view.data.turn ?? active;
      if (turn === undefined) continue;

      end = {
        turn,
        outcome: "interrupted" as const,
        runtime_ms: null,
        cost_usd: null,
      };
    } else {
      continue;
    }

    active = undefined;

    outcomes.set(id, {
      kind: "outcome",
      id: `turn_${end.turn}_${id}`,
      event_id: id,
      timestamp,
      ...end,
    });
  }

  return { outcomes, updates };
}
