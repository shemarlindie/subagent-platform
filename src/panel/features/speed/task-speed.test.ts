import { expect, test } from "vitest";

import type { SpeedReport } from "../../../core/shared/providers/session-reports.ts";
import { task } from "../../app/state/controller-test-harness.ts";
import type { Task } from "../../app/state/types.ts";
import { taskSpeed } from "./task-speed.ts";

const models = [
  {
    value: "opus",
    displayName: "Opus 5.5",
    description: "",
    speeds: [{ id: "fast", name: "Fast", description: "" }],
  },
  { value: "haiku", displayName: "Haiku 5.5", description: "" },
];

const speed = (overrides: Partial<Task>, speed?: SpeedReport) =>
  taskSpeed(
    {
      ...task("task-1"),
      provider: "claude",
      model: "opus",
      status: "running",
      provider_options: { claude: { speed } },
      ...overrides,
    },
    { models },
  );

const status = (...args: Parameters<typeof speed>) => speed(...args).status;

test("a task shows the speed its session reports, whatever it asked for", () => {
  expect(status({ speed: "standard" }, { speed: "fast" })).toBe("Fast");
  expect(status({}, { speed: "fast", paused: true })).toBe("Fast paused");
});

test("a speed picked during a turn waits for the next one", () => {
  const report = { speed: "standard" };
  const picked = { next_speed: "fast" };

  expect(status(picked, report)).toBe("Fast next turn");
  expect(status({ ...picked, status: "completed" }, report)).toBe("Fast");

  // Picking the running speed again leaves nothing to wait for.
  expect(status({ next_speed: "standard" }, report)).toBe("Standard");
});

// Haiku no longer offers Fast. The catalog can't tell for a custom model.
test.each([
  ["opus", false, undefined],
  ["haiku", true, "Fast is no longer available for this model."],
  ["custom", false, "Fast may no longer be available."],
])(
  "a turn at Fast on %s keeps showing it after Standard is picked",
  (model, disabled, hint) => {
    const picked = { model, next_speed: "standard" };
    const report = { speed: "fast" };

    expect(speed(picked, report)).toMatchObject({
      status: "Fast, Standard next turn",
      mark: { id: "fast", inactive: false },
      choices: [{ id: "standard" }, { id: "fast", disabled, hint }],
    });

    // A follow-up waiting for a free slot has no turn running yet.
    expect(status({ ...picked, status: "queued" }, report)).toBe("Standard");
  },
);

test("a selected speed the model no longer offers can still be turned off", () => {
  const ids = (selected: string) =>
    speed({ model: "haiku", next_speed: selected }).choices.map(({ id }) => id);

  expect(ids("fast")).toEqual(["standard", "fast"]);
  expect(ids("standard")).toEqual([]);
});
