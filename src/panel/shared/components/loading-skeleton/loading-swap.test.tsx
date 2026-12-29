// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { MOTION } from "../motion/motion-utils.ts";
import { LOADING_SKELETON_CONFIG } from "./loading-skeleton-config.ts";
import { LoadingSkeleton, SkeletonShape } from "./loading-skeleton.tsx";
import { LoadingSwap } from "./loading-swap.tsx";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function panel(loading: boolean, onSettled?: () => void) {
  return (
    <LoadingSwap
      loading={loading}
      onSettled={onSettled}
      skeleton={
        <LoadingSkeleton label="Loading records">
          <SkeletonShape />
        </LoadingSkeleton>
      }
    >
      <p>Loaded records</p>
    </LoadingSwap>
  );
}

function advance(milliseconds: number) {
  act(() => {
    vi.advanceTimersByTime(milliseconds);
  });
}

test("skips the skeleton when a request resolves before its delay", () => {
  vi.useFakeTimers();
  const view = render(panel(true));

  if (!LOADING_SKELETON_CONFIG.delay) {
    expect(view.getByRole("status", { name: "Loading records" })).toBeTruthy();

    return;
  }

  expect(view.queryByRole("status", { name: "Loading records" })).toBeNull();

  if (LOADING_SKELETON_CONFIG.delay > 1) {
    advance(LOADING_SKELETON_CONFIG.delay - 1);

    expect(view.queryByRole("status", { name: "Loading records" })).toBeNull();
  }

  view.rerender(panel(false));
  advance(LOADING_SKELETON_CONFIG.delay);

  expect(view.queryByRole("status", { name: "Loading records" })).toBeNull();
  expect(view.container.querySelector(".loading-swap-skeleton")).toBeNull();
  expect(view.getByText("Loaded records")).toBeTruthy();
});

test("shows the labeled skeleton after the configured delay and hands off accessibly", () => {
  vi.useFakeTimers();
  const view = render(panel(true));

  advance(LOADING_SKELETON_CONFIG.delay);

  const root = view.container.querySelector(".loading-swap");
  const skeleton = view.container.querySelector(".loading-swap-skeleton");
  const content = view.container.querySelector(".loading-swap-content");

  expect(view.getByRole("status", { name: "Loading records" })).toBeTruthy();
  expect(root?.getAttribute("aria-busy")).toBe("true");
  expect(content?.getAttribute("aria-hidden")).toBe("true");
  expect(content?.hasAttribute("inert")).toBe(true);

  view.rerender(panel(false));

  expect(view.getByRole("status", { name: "Loading records" })).toBeTruthy();
  expect(root?.getAttribute("aria-busy")).toBe("true");
  expect(content?.getAttribute("aria-hidden")).toBe("true");
  expect(skeleton?.getAttribute("aria-hidden")).toBeNull();

  if (LOADING_SKELETON_CONFIG.minimumVisible > 1) {
    advance(LOADING_SKELETON_CONFIG.minimumVisible - 1);

    expect(view.getByRole("status", { name: "Loading records" })).toBeTruthy();
  }

  advance(1);

  expect(view.queryByRole("status", { name: "Loading records" })).toBeNull();
  expect(root?.getAttribute("aria-busy")).toBeNull();
  expect(skeleton?.getAttribute("aria-hidden")).toBe("true");
  expect(skeleton?.hasAttribute("inert")).toBe(true);
  expect(content?.getAttribute("aria-hidden")).toBeNull();
  expect(content?.hasAttribute("inert")).toBe(false);
  expect(view.getByText("Loaded records")).toBeTruthy();
});

test("removes the outgoing skeleton after its minimum dwell with reduced motion", () => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const view = render(panel(true));

  advance(LOADING_SKELETON_CONFIG.delay);
  view.rerender(panel(false));

  advance(LOADING_SKELETON_CONFIG.minimumVisible);

  advance(0);

  expect(view.container.querySelector(".loading-swap-skeleton")).toBeNull();
});

test("a load interrupting the fade settles once after the last handoff", () => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const settled = vi.fn();
  const view = render(panel(true, settled));
  const { minimumVisible } = LOADING_SKELETON_CONFIG;
  advance(LOADING_SKELETON_CONFIG.delay);
  advance(minimumVisible);
  view.rerender(panel(false, settled));
  expect(view.queryByRole("status")).toBeNull();

  view.rerender(panel(true, settled));
  view.rerender(panel(false, settled));
  expect(view.getByRole("status", { name: "Loading records" })).toBeTruthy();
  advance(minimumVisible);
  expect(settled).not.toHaveBeenCalled();
  advance(MOTION.loadingCrossfade);
  expect(settled).toHaveBeenCalledOnce();
});
