// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { useActiveTabInView } from "./use-active-tab-in-view.ts";

afterEach(cleanup);

function TabsHarness({
  value,
  layoutKey,
}: {
  value: string;
  layoutKey: string;
}) {
  const listRef = useActiveTabInView(value, { layoutKey });

  return (
    <div ref={listRef} role="tablist">
      <button id="tab-task" role="tab" aria-selected={value === "task"}>
        Task
      </button>
      <button id="tab-models" role="tab" aria-selected={value === "models"}>
        Models
      </button>
    </div>
  );
}

test("scrolls the selected tab into view when selection or layout changes", () => {
  const view = render(<TabsHarness value="task" layoutKey="vertical" />);
  const list = view.getByRole("tablist");
  const task = view.getByRole("tab", { name: "Task" });
  const models = view.getByRole("tab", { name: "Models" });
  const scrollTo = vi.fn();

  Object.defineProperties(list, {
    clientWidth: { value: 100 },
    scrollTo: { value: scrollTo },
  });

  Object.defineProperties(task, {
    offsetLeft: { value: 12 },
    offsetWidth: { value: 50 },
  });

  Object.defineProperties(models, {
    offsetLeft: { value: 120 },
    offsetWidth: { value: 50 },
  });

  view.rerender(<TabsHarness value="task" layoutKey="horizontal" />);
  expect(scrollTo).not.toHaveBeenCalled();

  view.rerender(<TabsHarness value="models" layoutKey="horizontal" />);

  expect(scrollTo).toHaveBeenCalledWith({
    left: 82,
    behavior: expect.any(String),
  });

  list.scrollLeft = 150;
  view.rerender(<TabsHarness value="models" layoutKey="vertical" />);

  expect(scrollTo).toHaveBeenLastCalledWith({
    left: 108,
    behavior: expect.any(String),
  });
});
