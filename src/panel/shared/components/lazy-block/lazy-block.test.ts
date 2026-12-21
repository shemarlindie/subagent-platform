// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { getElement } from "../../utils/dom-test-harness.ts";
import { LazyBlock, scrollParent } from "./lazy-block.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Entry = {
  isIntersecting: boolean;
  boundingClientRect: { height: number };
};

// jsdom has no IntersectionObserver; keep each callback so tests can report
// the block entering and leaving view by hand.
function mockObserver() {
  const observers: {
    callback: (entries: Entry[]) => void;
    root: unknown;
    disconnected: boolean;
  }[] = [];

  class Observer {
    private record;
    constructor(
      callback: (entries: Entry[]) => void,
      options: { root: unknown },
    ) {
      this.record = { callback, root: options.root, disconnected: false };
      observers.push(this.record);
    }

    observe() {}
    disconnect() {
      this.record.disconnected = true;
    }
  }

  vi.stubGlobal("IntersectionObserver", Observer);

  return observers;
}

const rows = () =>
  createElement(LazyBlock, { estimate: 40, children: () => "rows" });

function mountBlock() {
  const observers = mockObserver();
  const view = render(rows());
  const block = getElement<HTMLElement>(view.container, ":scope > div");
  const [observer] = observers;
  assert.ok(observer);

  return { block, observer };
}

test("a block mounts its rows in view and keeps its measured height out of view", () => {
  const { block, observer } = mountBlock();
  assert.equal(block.textContent, "");
  assert.equal(block.style.height, "40px");

  act(() =>
    observer.callback([
      { isIntersecting: true, boundingClientRect: { height: 40 } },
    ]),
  );

  assert.equal(block.textContent, "rows");
  assert.equal(block.style.height, "");

  act(() =>
    observer.callback([
      { isIntersecting: false, boundingClientRect: { height: 75 } },
    ]),
  );

  assert.equal(block.textContent, "");
  assert.equal(block.style.height, "75px");
});

test("a batch of observer entries leaves a block in its latest state", () => {
  const { block, observer } = mountBlock();

  // Scrolled out and back before the observer reported: the block stays shown.
  act(() =>
    observer.callback([
      { isIntersecting: false, boundingClientRect: { height: 60 } },
      { isIntersecting: true, boundingClientRect: { height: 60 } },
    ]),
  );

  assert.equal(block.textContent, "rows");
});

/** Give jsdom a vertical scroll range that can change during a resize. */
function scrollBox(overflowing: boolean) {
  const element = document.createElement("div");
  element.style.overflowY = "auto";

  Object.defineProperties(element, {
    scrollHeight: { value: 500 },
    clientHeight: { get: () => (overflowing ? 100 : 500) },
  });

  return { element, overflow: (value: boolean) => (overflowing = value) };
}

test("the scroll area is the nearest ancestor that overflows, else the viewport", () => {
  const outer = scrollBox(true).element;
  const inner = scrollBox(false).element;
  const element = document.createElement("div");
  inner.append(element);
  outer.append(inner);
  document.body.append(outer);
  onTestFinished(() => outer.remove());
  expect(scrollParent(element)).toBe(outer);
  expect(scrollParent(outer)).toBeNull();
});

/** Mount inside the inner scroller and run each resize frame immediately. */
function mountScrollingBlock() {
  const observers = mockObserver();

  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    callback(0);

    return 0;
  });

  const outer = scrollBox(false);
  const inner = scrollBox(true);
  outer.element.append(inner.element);
  document.body.append(outer.element);
  onTestFinished(() => outer.element.remove());
  const view = render(rows(), { container: inner.element });

  return { observers, inner, outer, view };
}

test("after a resize changes which box scrolls, blocks watch the new one", () => {
  const { observers, inner, outer } = mountScrollingBlock();
  expect(observers.at(-1)?.root).toBe(inner.element);

  // A resize that leaves the same box scrolling keeps the observer.
  window.dispatchEvent(new Event("resize"));
  assert.equal(observers.length, 1);

  // A narrower frame: now the outer box scrolls and the inner one fits.
  inner.overflow(false);
  outer.overflow(true);
  window.dispatchEvent(new Event("resize"));
  const [first, second] = observers;
  assert.equal(observers.length, 2);
  assert.ok(first && second);
  assert.equal(first.disconnected, true);
  expect(second.root).toBe(outer.element);
});

test("a scroll area changing size, without a window resize, also re-finds it", () => {
  // jsdom has no ResizeObserver; record what is watched and report by hand.
  const watched = new Set<Element>();
  let report = () => {};

  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        report = callback;
      }

      observe(element: Element) {
        watched.add(element);
      }

      unobserve(element: Element) {
        watched.delete(element);
      }
    },
  );

  const { observers, inner, outer, view } = mountScrollingBlock();
  assert.equal(watched.size, 1);
  assert.ok(watched.has(inner.element));

  // A taller header leaves the inner box without room, and the outer one
  // scrolls instead; only the inner box's size changed.
  inner.overflow(false);
  outer.overflow(true);
  report();
  expect(observers.at(-1)?.root).toBe(outer.element);
  assert.equal(watched.size, 1);
  assert.ok(watched.has(outer.element));

  view.unmount();
  assert.equal(watched.size, 0);
});
