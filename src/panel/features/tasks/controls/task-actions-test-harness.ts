import { onTestFinished, vi } from "vitest";

import { initialState } from "../../../app/state/initial-state.ts";
import type { Snapshot } from "../../../app/state/types.ts";
import { undoRecorder } from "../../../app/state/undo-test-harness.ts";
import { TaskActions } from "./task-actions.ts";
import type { TaskBatchContext } from "./task-batches.ts";
import { TimingReporter } from "./timing-reporter.ts";

/** Task actions with an in-memory list, controllable tool calls and recorded Undo entries. */
export function setupTaskActions(
  tool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown> = async () => {},
) {
  let state: Snapshot = initialState();
  const busyChanges: boolean[] = [];
  const { recorder, entries } = undoRecorder();

  const patch = (values: Partial<Snapshot>) => {
    if (values.busy !== undefined) busyChanges.push(values.busy);
    state = { ...state, ...values };
  };

  const context = {
    snapshot: () => state,
    closed: () => false,
    patch,
    tool: vi.fn(tool),
    open: vi.fn(),
    invalidateListReads: vi.fn(),
    refresh: vi.fn(async () => {}),
    report: vi.fn(),
    forgetQuestion: vi.fn(),
    leaveSelection: vi.fn(() =>
      patch({ previousTask: state.selected, selected: undefined }),
    ),
    select: vi.fn(async (id: string) => patch({ selected: id })),
    undo: recorder,
  };

  const timing = new TimingReporter(context);
  onTestFinished(() => timing.dispose());

  return {
    actions: new TaskActions({
      ...context,
      tool: context.tool as TaskBatchContext["tool"],
      timing,
    }),
    context,
    entries,
    busyChanges,
  };
}
