// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import {
  getElement,
  stubProperty,
} from "../../../shared/utils/dom-test-harness.ts";
import { TaskListScrollbar } from "./task-list-scrollbar.tsx";

afterEach(cleanup);

function setup() {
  const view = render(<div id="task-list" />);
  const scroller = getElement<HTMLDivElement>(view.container, "#task-list");
  let scrollTop = 50;

  Object.defineProperties(scroller, {
    clientHeight: { value: 100 },
    scrollHeight: { value: 300 },
    scrollTop: {
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.max(0, Math.min(value, 200));
      },
    },
  });

  render(<TaskListScrollbar scrollerRef={{ current: scroller }} />);

  const thumb = screen.getByRole("scrollbar", {
    name: "Task list scroll position",
  });

  return { scroller, thumb };
}

test("shows a proportional thumb for an overflowing list", () => {
  const { scroller, thumb } = setup();

  expect(thumb.getAttribute("aria-controls")).toBe("task-list");
  expect(thumb.getAttribute("aria-valuenow")).toBe("25");
  expect(Number.parseFloat(thumb.style.height)).toBeCloseTo(100 / 3);
  expect(thumb.style.transform).toContain("16.666");
  expect(scroller.scrollTop).toBe(50);
});

test("keyboard controls scroll by a small step or page and clamp at both ends", async () => {
  const { scroller, thumb } = setup();

  fireEvent.keyDown(thumb, { key: "ArrowDown" });
  expect(scroller.scrollTop).toBe(90);
  fireEvent.scroll(scroller);
  await waitFor(() => expect(thumb.getAttribute("aria-valuenow")).toBe("45"));

  fireEvent.keyDown(thumb, { key: "PageDown" });
  expect(scroller.scrollTop).toBe(190);
  fireEvent.keyDown(thumb, { key: "End" });
  expect(scroller.scrollTop).toBe(200);
  fireEvent.keyDown(thumb, { key: "ArrowDown" });
  expect(scroller.scrollTop).toBe(200);

  fireEvent.keyDown(thumb, { key: "Home" });
  expect(scroller.scrollTop).toBe(0);
  fireEvent.keyDown(thumb, { key: "ArrowUp" });
  expect(scroller.scrollTop).toBe(0);
});

test("dragging maps pointer movement to scroll distance and stops on pointer up", () => {
  const { scroller, thumb } = setup();
  const setCapture = vi.fn();
  const releaseCapture = vi.fn();

  stubProperty(thumb, "setPointerCapture", setCapture);
  stubProperty(thumb, "releasePointerCapture", releaseCapture);

  fireEvent.pointerDown(thumb, { pointerId: 3, clientY: 10 });
  fireEvent.pointerMove(thumb, { pointerId: 3, clientY: 20 });
  expect(scroller.scrollTop).toBeCloseTo(80);

  fireEvent.pointerUp(thumb, { pointerId: 3, clientY: 20 });
  fireEvent.pointerMove(thumb, { pointerId: 3, clientY: 30 });
  expect(scroller.scrollTop).toBeCloseTo(80);
  expect(setCapture).toHaveBeenCalledWith(3);
  expect(releaseCapture).toHaveBeenCalledWith(3);
});
