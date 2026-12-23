import { catalogEntry } from "../../../core/shared/providers/policy.ts";
import {
  reportedSpeed,
  speedChoices,
  STANDARD_SPEED,
} from "../../../core/shared/providers/speed.ts";
import { busyStatuses } from "../../../core/shared/tasks/model.ts";
import { titleCase, withFinalPeriod } from "../../../core/shared/text.ts";
import type { Task } from "../../app/state/types.ts";
import type { ChatState } from "../tasks/chat/chat-state.ts";

export type TaskSpeed = ReturnType<typeof taskSpeed>;

/**
 * A task's speed: the one picked for its next turn, or else the one its session
 * reports. Each choice its model offers says what it gains and costs now.
 */
export function taskSpeed(
  task: Task,
  chat: Pick<ChatState, "models"> | undefined,
) {
  const report = reportedSpeed(task);
  const current = report?.speed ?? task.speed ?? STANDARD_SPEED;
  const id = task.next_speed ?? current;

  const running = busyStatuses.includes(task.status);
  const next = running && id !== current;
  const paused = running && !next && !!report?.paused;

  const model = catalogEntry(chat?.models ?? [], task.model || "default");

  const choices = speedChoices(model?.speeds, id).map((choice) => {
    let { description } = choice;

    if (choice.id !== id && choice.switchNote) {
      description = `${withFinalPeriod(description)} ${choice.switchNote}`;
    } else if (choice.id === id && paused) {
      description =
        "Running at Standard for now. A rate limit or usage credits can cause this.";
    }

    return { ...choice, description };
  });

  let status =
    choices.find((choice) => choice.id === id)?.name ?? titleCase(id);

  if (paused) status += " paused";
  if (next) status += " next turn";

  return { id, status, paused, next, choices };
}
