import { z } from "zod";

import type { Control } from "../../../features/tasks/runtime/control.ts";
import { taskId, tool } from "./definition.ts";

/** App-only reads for a task's Activity tab and Details. */
export function activityTools(c: Control, owner: string) {
  return {
    app_get_original_response: tool({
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
