import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { onTestFinished, vi } from "vitest";

import { ControllerContext } from "../../../app/state/controller-context.tsx";
import { setup } from "../../../app/state/controller-test-harness.ts";
import type { Snapshot } from "../../../app/state/types.ts";
import { TaskList } from "./task-list.tsx";

/** Mount a loaded task list and publish later snapshots without remounting it. */
export function renderTaskList(patch: Partial<Snapshot>) {
  const { controller } = setup();
  onTestFinished(() => controller.dispose());
  onTestFinished(cleanup);

  const snapshot = vi.spyOn(controller, "getSnapshot").mockReturnValue({
    ...controller.getSnapshot(),
    connected: true,
    taskListLoading: false,
    ...patch,
  });

  const list = () =>
    createElement(
      ControllerContext.Provider,
      { value: controller },
      createElement(TaskList),
    );

  const view = render(list());

  const update = (next: Partial<Snapshot>) => {
    snapshot.mockReturnValue({ ...controller.getSnapshot(), ...next });
    view.rerender(list());
  };

  return { controller, view, update };
}
