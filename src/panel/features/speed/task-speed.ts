import { catalogEntry } from "../../../core/shared/providers/policy.ts";
import {
  reportedSpeed,
  speedChoices,
  STANDARD_SPEED,
} from "../../../core/shared/providers/speed.ts";
import type {
  ModelChoice,
  SpeedChoice,
} from "../../../core/shared/providers/types.ts";
import { titleCase, withFinalPeriod } from "../../../core/shared/text.ts";
import type { Task } from "../../app/state/types.ts";

const SPEED_PAUSED =
  "Running at Standard for now, because of a rate limit or usage credits.";

export type TaskSpeed = ReturnType<typeof taskSpeed>;

/**
 * A task's speed: the one its session reports, or the one the user picked
 * since. A pick during a turn waits for the next one. `models` is the catalog
 * of the task's project, which decides the speeds it can change to.
 */
export function taskSpeed(task: Task, models: readonly ModelChoice[]) {
  const report = reportedSpeed(task);
  const running = ["starting", "running", "waiting"].includes(task.status);

  const reported =
    report &&
    (report.turn >= (task.speed_from_turn ?? 0) || report.speed === task.speed);

  const id = reported ? report.speed : (task.speed ?? STANDARD_SPEED);
  const paused = running && !!reported && !!report.paused;
  const next = running && !reported && !!task.speed_from_turn;
  const model = catalogEntry(models, task.model || "default");
  const choices = speedChoices(model?.speeds);

  const name =
    choices.find((choice) => choice.id === id)?.name ?? titleCase(id);

  let status = name;
  if (paused) status = `${name} paused`;
  if (next) status = `${name} next turn`;

  return { id, name, status, paused, next, choices };
}

/** What a speed gains and costs a task, from where the task is now. */
export function taskSpeedNote(
  { id, paused }: Pick<TaskSpeed, "id" | "paused">,
  { id: choice, description, switchNote }: SpeedChoice,
) {
  if (choice !== id) {
    return [description, switchNote]
      .map((note) => note && withFinalPeriod(note))
      .filter(Boolean)
      .join(" ");
  }

  return paused ? SPEED_PAUSED : withFinalPeriod(description);
}
