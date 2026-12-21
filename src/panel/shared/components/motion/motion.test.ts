// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render } from "@testing-library/react";
import { createElement, useRef } from "react";
import { expect, test, vi } from "vitest";

import {
  captureAnimations,
  type AnimationCall,
} from "../../utils/dom-test-harness.ts";
import { Presence } from "./presence.tsx";
import { useAnimatedHeight } from "./use-animated-height.ts";

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
  configurable: true,
  writable: true,
  value: true,
});

/** Runs an animation's finish handler, as the browser would when it ends. */
function finish(call: AnimationCall) {
  assert.ok(call.animation.onfinish, "The animation has a finish handler");
  call.animation.onfinish();
}

function mockMotion() {
  const { calls, media } = captureAnimations();

  return {
    calls,
    latest() {
      const call = calls.at(-1);
      assert.ok(call, "An animation started");

      return call;
    },
    reduce() {
      media.matches = true;
    },
  };
}

const notice = (show: boolean, text = "Saved") =>
  createElement(
    Presence,
    { show },
    show && createElement("div", { className: "notice" }, text),
  );

test("Presence keeps the last content inert until its exit finishes", (t) => {
  t.onTestFinished(cleanup);
  const motion = mockMotion();
  const view = render(notice(true, "Permission needed"));
  assert.equal(motion.calls.length, 0, "Initial content appears in place");
  view.rerender(notice(false));
  const element = view.container.querySelector<HTMLElement>(".notice");
  assert.ok(element, "Exiting content stays mounted");
  assert.equal(element.textContent, "Permission needed");

  assert.ok(
    element.closest(".presence")?.hasAttribute("inert"),
    "Exiting content cannot be interacted with",
  );

  const exit = motion.latest();
  expect(exit.element).toBe(element);
  act(() => finish(exit));
  expect(view.container.querySelector(".notice")).toBeNull();

  view.rerender(notice(true, "Claude has a question"));
  const entrance = motion.latest();
  assert.equal(entrance.element.textContent, "Claude has a question");
});

test("Presence pop variant respects reduced motion", (t) => {
  t.onTestFinished(cleanup);
  const motion = mockMotion();

  const button = (show: boolean) =>
    createElement(
      Presence,
      { show, variant: "pop" },
      createElement("button", null, "Latest"),
    );

  const view = render(button(false));
  view.rerender(button(true));
  motion.reduce();
  const count = motion.calls.length;
  view.rerender(button(false));
  assert.equal(motion.calls.length, count, "Reduced motion skips the exit");
  expect(view.container.querySelector("button")).toBeNull();
});

function Grow({ open, appear }: { open: boolean; appear?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useAnimatedHeight(ref, open, appear);

  return createElement("div", { ref, "data-open": open || undefined });
}

test("useAnimatedHeight skips mounting and animates subsequent size changes", (t) => {
  t.onTestFinished(cleanup);
  const motion = mockMotion();

  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.dataset.open ? 120 : 40;
    },
  );

  const view = render(createElement(Grow, { open: false }));
  assert.equal(motion.calls.length, 0, "Mounting does not animate");
  view.rerender(createElement(Grow, { open: true }));
  const grow = motion.latest();
  assert.equal(motion.calls.length, 1);
  act(() => finish(grow));
  view.rerender(createElement(Grow, { open: false }));
  assert.equal(motion.calls.length, 2);
});

test("useAnimatedHeight eases appearing content from zero unless motion is reduced", (t) => {
  t.onTestFinished(cleanup);
  const motion = mockMotion();

  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(120);

  render(createElement(Grow, { open: true, appear: true }));
  assert.equal(motion.calls.length, 1);

  expect(motion.calls[0]?.frames.map((frame) => frame.height)).toEqual([
    "0px",
    "120px",
  ]);

  motion.reduce();
  render(createElement(Grow, { open: true, appear: true }));
  assert.equal(motion.calls.length, 1, "Reduced motion shows it at full size");
});
