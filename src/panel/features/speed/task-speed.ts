import { catalogEntry } from "../../../core/shared/providers/policy.ts";
import {
  offersSpeed,
  reportedSpeed,
  speedChoices,
  STANDARD_SPEED,
} from "../../../core/shared/providers/speed.ts";
import { busyStatuses } from "../../../core/shared/tasks/model.ts";
import { titleCase } from "../../../core/shared/text.ts";
import type { Task } from "../../app/state/types.ts";
import type { ChatState } from "../tasks/chat/chat-state.ts";
import { speedNote } from "./speed-note.ts";

export type TaskSpeed = ReturnType<typeof taskSpeed>;

/**
 * A task's speed: the one its turn runs at, and the one picked for the next.
 * Each choice its model offers says what it gains and costs now.
 */
export function taskSpeed(
  task: Task,
  chat: Pick<ChatState, "models"> | undefined,
) {
  const report = reportedSpeed(task);
  const latest = report?.speed ?? task.speed ?? STANDARD_SPEED;
  const id = task.next_speed ?? latest;

  const running =
    task.status !== "queued" && busyStatuses.includes(task.status);

  const current = running ? latest : id;
  const next = id !== current;
  const paused = running && !!report?.paused;
  // The bolt marks a faster speed, so a pick shows early only at Standard.
  const marked = current === STANDARD_SPEED ? id : current;

  const model = catalogEntry(chat?.models ?? [], task.model || "default");

  const choices = speedChoices(model?.speeds, current, id).map((choice) => {
    const { id: speed, name } = choice;
    const withdrawn = !!model && !offersSpeed(model, speed);
    // The service refuses a withdrawn speed, unless it's already picked.
    const disabled = withdrawn && speed !== id;
    let issue: string | undefined;

    if (paused && speed === current && !disabled) {
      issue = `${name} is paused, so this turn runs at Standard. A rate limit or usage credits can cause this.`;
    } else if (withdrawn) {
      issue = `${name} is no longer available for this model.`;
    } else if (!model && speed !== STANDARD_SPEED) {
      issue = `${name} may no longer be available.`;
    }

    const note = issue ?? speedNote(choice);

    // A speed in use needs no description, only what's wrong with it.
    const inUse = [STANDARD_SPEED, current, id].includes(speed);
    const hint = issue ?? (inUse ? undefined : note);

    return { ...choice, note, hint, disabled };
  });

  const name = (speed: string) =>
    choices.find((choice) => choice.id === speed)?.name ?? titleCase(speed);

  let status = name(marked);
  if (paused) status += " paused";
  if (next) status += marked === id ? " next turn" : `, ${name(id)} next turn`;

  const mark = { id: marked, inactive: paused || marked !== current };

  return { id, status, paused, next, mark, choices };
}
