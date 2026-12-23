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
];

const status = (overrides: Partial<Task>, speed?: SpeedReport) =>
  taskSpeed(
    {
      ...task("task-1"),
      provider: "claude",
      status: "running",
      turn: 2,
      provider_options: { claude: { speed } },
      ...overrides,
    },
    models,
    "opus",
  ).status;

test("a task shows the speed its session reports, whatever it asked for", () => {
  expect(status({ speed: "fast" }, { turn: 2, speed: "standard" })).toBe(
    "Standard",
  );

  expect(status({}, { turn: 2, speed: "fast" })).toBe("Fast");

  expect(status({}, { turn: 2, speed: "fast", paused: true })).toBe(
    "Fast paused",
  );
});

test("a speed picked during a turn waits for the next one", () => {
  const report = { turn: 2, speed: "standard" };
  const picked = { speed: "fast", speed_from_turn: 3 };

  expect(status(picked, report)).toBe("Fast next turn");
  expect(status({ ...picked, status: "completed" }, report)).toBe("Fast");

  // Picking the running speed again leaves nothing to wait for.
  expect(status({ ...picked, speed: "standard" }, report)).toBe("Standard");

  expect(status({ ...picked, turn: 3 }, { turn: 3, speed: "fast" })).toBe(
    "Fast",
  );
});
