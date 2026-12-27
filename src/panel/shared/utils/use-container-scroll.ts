import { useEffect, useEffectEvent, type RefObject } from "react";

import { scrollContainer } from "./scroll-container.ts";

/**
 * Calls `onScroll` for each `scroll` and `scrollend` event of the container
 * that scrolls `viewportRef`, which may be the view itself or an ancestor.
 * `onScrollAway` runs before wheel or keyboard input scrolls the container up.
 */
export function useContainerScroll(
  viewportRef: RefObject<HTMLElement | null>,
  onScroll: (event: Event) => void,
  onScrollAway: () => void,
) {
  const handle = useEffectEvent(onScroll);
  const away = useEffectEvent(onScrollAway);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const document = viewport.ownerDocument;

    const listener = (event: Event) => {
      if (event.target === scrollContainer(viewport)) handle(event);
    };

    // Nested scrollers keep a gesture until their boundary allows chaining.
    const reachesContainer = (event: Event) => {
      const { target } = event;
      if (event.defaultPrevented || !(target instanceof Node)) return false;

      const container = scrollContainer(viewport);
      if (target !== container && !viewport.contains(target)) return false;

      let element = target instanceof Element ? target : null;

      while (element && element !== container) {
        const style = getComputedStyle(element);

        if (
          /auto|scroll/.test(style.overflowY) &&
          (element.scrollTop > 0 ||
            /contain|none/.test(style.overscrollBehaviorY))
        ) {
          return false;
        }

        element = element.parentElement;
      }

      return true;
    };

    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && event.deltaY < 0 && reachesContainer(event)) away();
    };

    const keyDown = (event: KeyboardEvent) => {
      const target = event.target;

      if (
        !reachesContainer(event) ||
        (target instanceof HTMLElement &&
          (target.isContentEditable ||
            /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))
      ) {
        return;
      }

      if (
        ["ArrowUp", "PageUp", "Home"].includes(event.key) ||
        (event.key === " " && event.shiftKey)
      ) {
        away();
      }
    };

    document.addEventListener("scroll", listener, true);
    document.addEventListener("scrollend", listener, true);
    document.addEventListener("wheel", wheel, { capture: true, passive: true });
    document.addEventListener("keydown", keyDown);

    return () => {
      document.removeEventListener("scroll", listener, true);
      document.removeEventListener("scrollend", listener, true);
      document.removeEventListener("wheel", wheel, true);
      document.removeEventListener("keydown", keyDown);
    };
  }, [viewportRef]);
}
