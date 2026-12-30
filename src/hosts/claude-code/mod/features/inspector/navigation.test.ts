import { expect, test, vi } from "vitest";

import { task } from "../../../../../panel/app/state/controller-test-harness.ts";
import { initialState } from "../../../../../panel/app/state/initial-state.ts";
import { LocalState } from "../../runtime/local-state.ts";
import { canOpenTask } from "./navigation.ts";

test("tasks don't open over a desk that waits for an answer", () => {
  const local = new LocalState(vi.fn(), vi.fn());
  const selected = task("a");
  const state = initialState({ selected: selected.id });
  state.tasks = [selected];
  expect(canOpenTask(state, local)).toBe(true);

  selected.pending_input = {
    id: "request",
    kind: "permission",
    tool: "Bash",
    input: {},
  };

  expect(canOpenTask(state, local)).toBe(false);
  expect(canOpenTask({ ...state, browsing: true }, local)).toBe(true);
});
