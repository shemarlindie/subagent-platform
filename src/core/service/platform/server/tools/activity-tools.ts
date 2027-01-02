import { z } from "zod";

import type { Control } from "../../../features/tasks/runtime/control.ts";
import { taskCursor, taskId, tool, type ToolContext } from "./definition.ts";

/** The agent's read of a task's execution log. */
export function agentActivityTools({ c, owner }: ToolContext) {
  return {
    list_events: tool({
      title: "Read task activity",
      additional: true,
      readOnly: true,
      description:
        "Read the full ordered execution log after an optional cursor: tool calls, worker messages and lifecycle events. For the conversation, use list_messages.",
      schema: taskCursor,
      run: (a) => c.store.events(a.task_id, owner, a.after),
    }),
  };
}

/** App-only reads for a task's Activity tab and Details. */
export function activityTools(c: Control, owner: string) {
  return {
    app_get_original_response: tool({
      title: "Read original response",
      readOnly: true,
      description:
        "User interface only: resolve one original response belonging to this task. Missing originals return unavailable.",
      schema: taskId.extend({ response_ref: z.string().min(1) }),
      run: (a) => {
        const original = c.store.originalResponse(
          a.task_id,
          owner,
          a.response_ref,
        );

        return original === undefined
          ? { available: false }
          : { available: true, original };
      },
    }),
    app_get_turn_activity: tool({
      title: "Read turn activity",
      readOnly: true,
      description:
        "User interface only: one turn's activity for the panel's Activity tab: the events after the previous turn's closing status event through this turn's, or to the newest event while the turn runs. Its newest events come with a tally of the older ones, as a view's Activity gives them.",
      schema: taskId.extend({ turn: z.number().int().positive() }),
      run: (a) => {
        return c.activity.turn(c.store.get(a.task_id, owner), a.turn);
      },
    }),
  };
}
