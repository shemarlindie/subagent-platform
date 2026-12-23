import { catalogEntry } from "../../../core/shared/providers/policy.ts";
import {
  reportedSpeed,
  speedChoices,
  STANDARD_SPEED,
} from "../../../core/shared/providers/speed.ts";
import type { SpeedChoice } from "../../../core/shared/providers/types.ts";
import { busyStatuses } from "../../../core/shared/tasks/model.ts";
import { titleCase, withFinalPeriod } from "../../../core/shared/text.ts";
import type { Task } from "../../app/state/types.ts";
import type { ChatState } from "../tasks/chat/chat-state.ts";

const SPEED_PAUSED =
  "Running at Standard for now, because of a rate limit or usage credits.";

export type TaskSpeed = ReturnType<typeof taskSpeed>;

/**
 * A task's speed: the one picked for its next turn, or else the one its session
 * reports. Its chat has the models the next turn is offered, and each speed the
 * task's model offers says what it gains and costs the task now.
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

  const describe = ({ id: choice, description, switchNote }: SpeedChoice) => {
    if (choice !== id && switchNote) {
      return `${withFinalPeriod(description)} ${switchNote}`;
    }

    return paused && choice === id ? SPEED_PAUSED : description;
  };

  const model = catalogEntry(chat?.models ?? [], task.model || "default");

  const choices = speedChoices(model?.speeds, id).map((choice) => ({
    ...choice,
    description: describe(choice),
  }));

  let status =
    choices.find((choice) => choice.id === id)?.name ?? titleCase(id);

  if (paused) status += " paused";
  if (next) status += " next turn";

  return { id, status, paused, next, choices };
}
