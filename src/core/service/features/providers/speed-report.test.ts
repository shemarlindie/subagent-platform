import { expect, test, vi } from "vitest";

import type { Task } from "../../../shared/tasks/model.ts";
import { recordSpeed } from "./speed-report.ts";

test("a faster speed the session refuses stays on as paused, so the user can turn it off", () => {
  const sessionOption = vi.fn<(name: string, value: unknown) => void>();

  for (const speed of ["fast", "standard", undefined]) {
    recordSpeed({ task: { speed } as Task, sessionOption }, "standard");
  }

  const standard = ["speed", { speed: "standard" }];

  expect(sessionOption.mock.calls).toEqual([
    ["speed", { speed: "fast", paused: true }],
    standard,
    standard,
  ]);
});
